#!/usr/bin/env python3
"""Observer sidecar for one instrumented, isolated OpenAirInterface deployment.

Read actual OAI scheduler lines plus correlated MAC outcomes. The integration hooks
for a specific OAI build own protocol observations, slot timing and loss injection.
"""
import json
import os
from pathlib import Path
import re
import sys
import time

TRACE = Path('/trace')
PROFILE = 'n78-40MHz-30kHz-106PRB-TDD-1L'
# gNB_scheduler_dlsch.c and gNB_scheduler_ulsch.c use output widths, not delimiters.
_DL = re.compile(r'(\d+)\.\s*(\d+) \[DLSCH/PDSCH/PUCCH\] RNTI ([\da-fA-F]+) ')
_UL = re.compile(r'ULSCH/PUSCH:\s*\d+\.\s*\d+ RNTI ([\da-fA-F]+) UL sched\s+(\d+)\.\s*(\d+) ')
_RB = re.compile(r'\bstart\s+(\d+) RB[sS]\s+(\d+) ')
_MCS = re.compile(r'\bMCS\s+(\d+) nrOfLayers\s+(\d+) ')
_HARQ = re.compile(r'\bTBS\s+(\d+) HARQ PID\s+(\d+) round\s+(\d+) ')


def grant(line, absolute_slot):
    """Use the air slot of the allocation. UL DCI precedes the scheduled PUSCH."""
    ul = _UL.search(line)
    if ul:
        rnti, frame, slot = ul.groups()
        direction = 'UL'
    else:
        dl = _DL.search(line)
        if not dl:
            raise ValueError('Unrecognized OAI scheduler record')
        frame, slot, rnti = dl.groups()
        direction = 'DL'
    if (int(frame), int(slot)) != divmod(absolute_slot % 20480, 20):
        raise ValueError('Mismatched radio clock or SFN wrap')
    rb, rate, harq = _RB.search(line), _MCS.search(line), _HARQ.search(line)
    if not rb or not rate or not harq or int(rate[2]) != 1:
        raise ValueError('Expected single-layer OAI grant metadata')
    return [absolute_slot, int(rnti, 16), direction, int(rb[1]), int(rb[2]), int(rate[1]),
            int(harq[2]), int(harq[3]), int(harq[1])]


class Collector:
    def __init__(self, run_id, output):
        self.run_id = run_id
        self.output = output
        self.clock = -1
        self.pending = {}
        self.rows = 0
        self.start = None
        self.cell = False

    def emit(self, kind, **data):
        self.output({'type': kind, 'runId': self.run_id, **data})

    def process(self, rec):
        kind = rec['type']
        if kind == 'cell':
            if self.cell or rec['profile'] != PROFILE:
                raise ValueError('Unexpected cell profile')
            self.cell = True
            self.emit('cell', profile=PROFILE)
        elif not self.cell:
            raise ValueError('Expected an observed radio profile')
        elif kind == 'clock':
            slot = rec['slot']
            if type(slot) is not int or slot < 0 or self.clock >= 0 and not self.clock <= slot <= self.clock+100:
                raise ValueError('Inconsistent radio clock')
            self.clock = slot
            self.emit('clock', slot=slot)
        elif kind == 'event':
            # Avoid exporting other fields, in particular raw subscriber identities.
            fields = ('slot', 'ue', 'kind', 'rnti', 'ip')
            self.emit('event', value={k: rec[k] for k in fields if k in rec})
        elif kind == 'grant':
            row = grant(rec['line'], rec['slot'])
            key = (*row[:3], row[6])
            if key in self.pending or len(self.pending) >= 512:
                raise ValueError('Duplicate or unmatched OAI grants')
            self.pending[key] = row
        elif kind == 'feedback':
            key = (rec['slot'], rec['rnti'], rec['direction'], rec['pid'])
            row = self.pending.pop(key)
            if type(rec['ack']) is not bool:
                raise ValueError('Missing HARQ outcome')
            self.emit('grant', value=row+[rec['ack']])
            self.rows += 1
        elif kind == 'armed':
            if self.start is not None or rec['firstSlot'] <= self.clock:
                raise ValueError('Unexpected measurement window')
            self.start = rec['firstSlot']
            self.emit('armed', firstSlot=self.start)
        elif kind == 'loss':
            if self.start is None:
                raise ValueError('Missing measurement window')
            self.emit('impairment', value={k: rec[k]-self.start for k in ('start', 'end')})
        elif kind == 'end':
            if (self.pending or self.rows != rec['rows'] or self.start is None
                    or self.clock < self.start + 160000):
                raise ValueError('Incomplete radio trace')
            self.emit('end', rows=self.rows)
        else:
            raise ValueError('Unexpected instrument record')


def main():
    run_id = os.environ['FLUXBENCH_RUN_ID']
    action = sys.argv[1]
    if action in ('arm', 'finish'):
        command = {'runId': run_id, 'action': action}
        if action == 'arm':
            command.update(firstSlot=int(sys.argv[2]), durationSlots=160000,
                           loss='one-user-data-attempt')
        pending = TRACE / (action + '.tmp')
        with pending.open('x') as out:
            json.dump(command, out)
        pending.rename(TRACE / (action + '.json'))
        return
    if action != 'watch':
        raise ValueError('Choose watch, arm or finish')
    collector = Collector(run_id, lambda e: print('FB5G ' + json.dumps(e), flush=True))
    with (TRACE / 'events.jsonl').open('ab+') as stream:
        stream.seek(0)
        while True:
            pos = stream.tell()
            line = stream.readline(65537)
            if len(line) > 65536:
                raise ValueError('Oversized radio record')
            if not line.endswith(b'\n'):
                stream.seek(pos)
                time.sleep(.005)
                continue
            record = json.loads(line)
            if record.get('runId') != run_id:
                raise ValueError('Unexpected session identity')
            collector.process(record)
            if record['type'] == 'end':
                # Stay alive until Compose teardown so a premature exit is always detectable.
                while True:
                    time.sleep(1)


if __name__ == '__main__':
    main()
