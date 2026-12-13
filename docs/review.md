# Review one tool together

Open the same tool on both computers. Choose **Project → Live review**. A review shares the current tool's stored settings, including any embedded data such as Touchstone files, netlists, calibration records or quotes. Check these before sharing. Other tools, Lab wiring and separate recording files stay local. Matching the tool settings alone may be insufficient to reproduce a result that depends on the OFDM source, external files or Lab wiring.

## Compare a file

Select **Save tool file** and share the resulting `.fluxbench-tool.json` file with your reviewer. They select **Compare file** under **Live review** to see a preview. This works offline. A tool file has its own format to prevent opening it as a complete project.

## Use a direct connection

1. The first person selects **Create invitation** and sends the code to a trusted reviewer through a private channel. Codes may contain local network addresses.
2. The reviewer pastes the invitation, selects **Join with invitation** and returns their reply code.
3. The first person pastes the reply and selects **Connect with reply**. Each browser sends the current tool settings. Both will then share edits to this tool while the session is connected.
4. Close the panel to edit. Select **Review changes** to see the other person's latest settings. **Apply their settings** replaces that tool's full settings, including values shortened in the preview. It leaves the rest of the project in place. Changes are never accepted automatically.
5. Choose **End session** to disconnect. Switching tools, reloading, opening a project or using Undo/Redo also ends a session. Use **Undo** to restore the previous settings after accepting an edit.

This is a peer-to-peer review for two people. The connection uses an ordered WebRTC data channel with no external signaling, STUN or TURN service. Direct connectivity and host candidates must be available. Browser privacy settings, separate networks and firewalls can prevent a connection. Use a tool file in those environments. No microphone or camera is used. A pending connection expires after three minutes.

## Reproduce the checks

The live test uses two independent browser contexts on the same host. Test the file path separately when the browser cannot establish a direct connection.

```sh
python3 tests/browser/studio_review.py --browser firefox
python3 tests/browser/studio_review.py --browser chromium --file-only
python3 tests/browser/studio_tabs.py --browser chromium
```

Local changes across tabs use browser storage independently of review sessions. See the [Studio field guide](studio.md).
