# FluxBench Masterplan 2027 bis 2030

**Ziel:** Eine Firma sagt: „Wow. Bevor wir Bauteile kaufen oder ins Labor gehen, testen wir es in FluxBench.“ Das soll für Elektronik, Robotik und Funk gelten.

**Stand:** 27.12.2026. Ausgangspunkt war Commit `341210b`. Die Läufe 1 und 2 sind abgenommen, F-25 ist noch teilweise offen. Den genauen Status führt `docs/masterplan-status.md`.

**So nutzt du den Plan:** Jede Aufgabe hat eine Nummer und einen Abnahmetest („Fertig“). Die Jahre sind Zielmarken. Entscheidend sind die **Tore** am Ende jedes Abschnitts: Erst wenn ein Tor offen ist, geht es weiter. Alle Zahlen in den Abnahmetests sind meine Zielwerte und keine Industrienormen. Passe sie an, sobald echte Nutzer andere Toleranzen nennen.

---

## 1. Die Idee, mit der du gewinnen kannst

### Was es schon gibt

| Bereich | Starke Werkzeuge | Was das für dich heißt |
|---|---|---|
| Elektronik | LTspice, PSpice, KiCad mit ngspice, Flux.ai. Ganz neu: BetterSPICE mit nach eigenen Angaben rund 160.000 Herstellermodellen in der Desktop-Version | Einen weiteren Schaltplan-Editor braucht niemand |
| Firmware | Wokwi, Renode, neu LabWired (STM32, nRF52, RP2040, ESP32) | Keinen eigenen Prozessor-Emulator bauen |
| Robotik | Gazebo, Isaac Sim, MuJoCo, Newton (NVIDIA, Google DeepMind, Disney Research), dazu Gemini Robotics als KI-Gehirn | Keine eigene Physik-Engine und keine Roboter-KI bauen. Prüfen, ob Akku, Motor und Funk mitmachen |
| Funk | MATLAB, GNU Radio, Sionna mit Raytracing | Keinen eigenen Raytracer bauen |

Gegen jedes dieser Werkzeuge einzeln verlierst du. **Gewinnen kannst du dort, wo sie aufhören.**

### Deine drei Vorteile

1. **Gemessenes Vertrauen.** Jedes Ergebnis zeigt, wie weit es bei echten Messungen danebenlag. Zum Beispiel: „Ausgangsspannung 3,31 V, bisherige Abweichung bei diesem Bauteil höchstens 1,8 %, aus 24 Messungen.“
2. **Das ganze Gerät in einem Lauf.** Akku, Schaltung, Firmware, Motor und Funk beeinflussen sich gegenseitig. Der Motor zieht Strom, die Spannung bricht ein, der Controller startet neu, die Funkverbindung ist weg. Solche Fehler findet ein Einzelwerkzeug nicht.
3. **Eine klare Antwort vor dem Kauf.** Nicht nur Kurven, sondern: Diese Teile kaufen, diese nicht, und diese drei Punkte musst du noch im Labor messen.

### Der Leitsatz

> FluxBench sagt vor der Messung, was herauskommt, und wie sicher es sich ist.

### Was du nicht versprechen darfst

„Nie wieder ins Labor“ stimmt nicht und kostet Vertrauen. EMV-Zulassung, Funkzulassung, Sicherheit und Lebensdauer müssen real geprüft werden. Das ehrliche Versprechen lautet: **weniger Fehlkäufe, weniger Platinenrunden und nur noch gezielte Labortermine.**

### Woran du Erfolg misst

| Kennzahl | 2027 | 2028 | 2029 | 2030 |
|---|---|---|---|---|
| Bauteile und Geräte mit Messpass | 25 | 150 | 500 | 2.000 |
| Blindvorhersagen innerhalb der angegebenen Unsicherheit | 80 % | 90 % | 95 % | 95 % |
| Fremde Teams, die jede Woche damit arbeiten | 3 | 15 | 60 | 250 |
| Belegte Fälle „Fehler vor dem Kauf gefunden“ | 3 | 25 | 150 | 1.000 |

Die letzte Zeile ist die wichtigste. Sterne auf GitHub zählen nicht.

---

## 2. Regeln, die vier Jahre gelten

1. **Vorhandene Engines anbinden, nicht nachbauen.** Eigener Code nur für Kopplung, Messpass, Bedienung und Funk-Kern.
2. **Nie still falsch.** Jedes Ergebnis ist `bestanden`, `durchgefallen`, `nicht geprüft` oder `nicht unterstützt`.
3. **Erst vorhersagen, dann messen.** Die Vorhersage wird mit Hash gespeichert, bevor jemand misst.
4. **Übersprungene Tests sind sichtbar.** Fehlt ein Pflichtwerkzeug in CI, ist der Lauf rot.
5. **Jeder Bug bekommt zuerst einen Test,** der ihn zeigt.
6. **Wer baut, nimmt nicht ab.** Ein anderer Agent oder Mensch prüft gegen eine unabhängige Referenz.
7. **Lizenzen vor Code.** Vor jeder Engine und jedem Modell prüfen, ob Nutzung und Weitergabe erlaubt sind.
8. **Kein Feature ohne Namen.** Ab 2028 braucht jedes größere Feature ein echtes Team, das es nutzen will.

### Vertrauensstufen für jedes Modell

| Stufe | Bedeutung | Anzeige |
|---|---|---|
| V0 | Idealisiert, nur zum Lernen | grau |
| V1 | Werte aus dem Datenblatt | gelb |
| V2 | Mit unabhängigem Simulator verglichen | blau |
| V3 | An einem echten Exemplar gemessen | grün |
| V4 | Mehrere Exemplare und Temperaturen, blind bestätigt | dunkelgrün |

Ein Gesamtergebnis bekommt höchstens die Stufe seines schwächsten wichtigen Modells.

---

## 3. Das Vorzeigeprojekt: FluxBot One

Ein kleiner, funkgesteuerter Roboter, den es **real und in FluxBench** gibt. Er verbindet alle drei Bereiche und ist dein dauerhafter Prüfstein.

- **Elektronik:** Akku, Schutzschaltung, Spannungsregler, Motortreiber, Strommessung
- **Firmware:** ein STM32 oder ESP32 mit Motorregelung und Watchdog
- **Robotik:** zwei Antriebsräder, Encoder, Lagesensor
- **Funk:** Sub-GHz- oder 2,4-GHz-Verbindung zur Basisstation

**Die Demo, die Firmen überzeugt:** Der Roboter fährt aus der Reichweite, die Pakete reißen ab, der Watchdog stoppt. Dann blockiert ein Rad, der Strom steigt, die Spannung bricht ein. FluxBench sagt Zeitpunkt und Werte vorher, danach läuft das Video vom echten Roboter daneben.

---

## 4. Abschnitt 0: Fundament (Januar bis März 2027)

### Offene Fehler schließen
- [ ] **F-01** Sandbox startet auf Ubuntu nicht (`--unshare-user` fehlt, `/etc/alternatives` nicht eingebunden). **Fertig:** Selbsttest besteht auf einem frischen Ubuntu als normaler Nutzer.
- [ ] **F-02** Mitgeliefertes FIR und `CLOCK_PERIOD_PS` bestehen die eigene Breitenprüfung nicht. **Fertig:** Alle 46 HDL- und Verifikationstests laufen, keiner wird übersprungen.
- [ ] **F-03** Pflichttests dürfen in CI nicht still übersprungen werden. **Fertig:** CI wird rot, wenn `bwrap` oder Verilator fehlt.
- [ ] **F-04** AWGN-Bezug hängt am ersten Burst. **Fertig:** Leiser erster Burst und Pausen ändern das SNR der Nutzdaten um höchstens 0,1 dB, oder das Tool verlangt `signal_power`.
- [ ] **F-05** Bruchteilverzögerung ist standardmäßig linear. **Fertig:** Neue Projekte nutzen den bandbegrenzten Filter, alte laden unverändert.
- [ ] **F-06** `HDLStream` in Python nutzt die Sandbox nicht. **Fertig:** Gleicher Schutz wie im Studio-Lauf.
- [ ] **F-07** Firmware-Weg (SIL), C++-Client und Modem-Prüfung vollständig testen. **Fertig:** Prüfbericht mit eigenen Beispielen, nicht nur den mitgelieferten.
- [ ] **F-08** Alle übrigen Punkte aus `FLUXBENCH_ANWEISUNGEN.md`, Phase 0 bis 2, abhaken oder begründet verschieben.

### Rechte und Projektform
- [ ] **F-10** Klären, ob dein Arbeitgeber oder andere Rechte am Code haben. **Fertig:** Schriftliche Antwort.
- [ ] **F-11** Geschäftsmodell grob wählen: alles offen, offener Kern mit bezahlten Diensten oder doppelte Lizenz. **Fertig:** Eine Seite mit Begründung.
- [ ] **F-12** Lizenz, Regeln für Beiträge und Namensprüfung. **Fertig:** Dateien im Repo, Namenskonflikte geprüft.
- [ ] **F-13** Lizenzliste für jede geplante Engine. **Fertig:** Tabelle mit Nutzung, Weitergabe und Pflichten.

### Architektur
- [ ] **F-20** Ein gemeinsames Projektformat für Schaltung, Firmware, Funk und Roboter: Einheiten, Versionen, Quellen, Hashes. **Fertig:** FluxBot One lässt sich in einer Datei beschreiben, alte Projekte werden umgewandelt.
- [ ] **F-21** Engine-Schnittstelle: laden, Startwert setzen, Zeitschritt rechnen, Zustand sichern, zurücksetzen, Fähigkeiten melden. **Fertig:** ngspice und RF World laufen beide darüber.
- [ ] **F-22** Gemeinsame Simulationszeit mit Ereignissen. **Fertig:** Zwei Engines mit unterschiedlichen Zeitschritten liefern zweimal bitgleiche Ergebnisse.
- [ ] **F-23** FMI als Austauschformat prüfen. **Fertig:** Eine fremde FMU läuft in FluxBench, oder es gibt eine begründete Absage.
- [ ] **F-24** Ergebnisformat mit Einheit, Unsicherheit, Vertrauensstufe und Herkunft. **Fertig:** Alle Bereiche nutzen dasselbe Format.
- [ ] **F-25** Eine Kommandozeile und eine Python-API für alles. **Fertig:** Alles aus der Oberfläche geht auch ohne sie.

### Mit echten Menschen sprechen
- [ ] **F-30** Zehn Gespräche: vier Elektronik, drei Funk, drei Robotik. Frag nach dem **letzten** Fehlkauf und dem letzten unnötigen Labortag, nicht nach Wünschen. **Fertig:** Zehn Notizen und die drei häufigsten Probleme.
- [ ] **F-31** Fünf reale, schon gelöste Fehlerfälle sammeln, mit Schaltplan und Messung. **Fertig:** Sie liegen als Testfälle im Repo, mit Erlaubnis.

**Tor 0:** Alle Prüfungen grün ohne versteckte Übersprünge, Rechte geklärt, ein Projektformat steht, zehn Gespräche geführt.

---

## 5. Abschnitt 1: Das Messlabor (ab Februar 2027, läuft dauerhaft)

**Das ist der eigentliche Schatz.** Code kann jeder kopieren, eine große Sammlung sauberer Messungen nicht.

### Aufbau
- [ ] **M-01** Geräteliste und Budget festlegen: Labornetzteil, elektronische Last, Oszilloskop, genaues Multimeter, Vektor-Netzwerkanalysator, zwei SDRs, Dämpfungsglieder, Temperaturfühler. Vorhandenes und Leihgeräte zuerst. **Fertig:** Liste mit „vorhanden, leihen, kaufen“.
- [ ] **M-02** Automatische Steuerung über SCPI und PyVISA. **Fertig:** Eine Kennlinie wird ohne Handgriff aufgenommen.
- [ ] **M-03** Sicherheitsregeln: Strom- und Spannungsgrenzen, Notabschaltung, Dämpfung vor jedem SDR-Eingang. **Fertig:** Die Software verweigert unsichere Einstellungen.
- [ ] **M-04** Messunsicherheit berechnen: Gerätegenauigkeit, Wiederholung, Aufbau. **Fertig:** Jede Messung hat eine Unsicherheit.
- [ ] **M-05** Offenes Messdatenformat mit Rohdaten, Aufbau, Foto, Gerät, Kalibrierstand und Temperatur. **Fertig:** Eine fremde Person kann eine Messung nachvollziehen.
- [ ] **M-06** Kamera liest Messgeräte ab, zum Beispiel mit Gemini Robotics ER 2. Der Mensch schreibt die Werte unabhängig mit, unsichere Ablesungen werden abgelehnt. Vor dem Senden fragt FluxBench nach, denn die Bilder gehen an einen Cloud-Dienst. **Fertig:** Bei 200 Ablesungen an drei Geräten stimmen mindestens 99 % der angenommenen Werte samt Vorzeichen und Einheit, das Foto liegt bei jedem Wert. Bis dahin zählt nur das Handprotokoll.

### Der Messpass
- [ ] **M-10** Vorlage pro Bauteiltyp: Diode, MOSFET, Regler, Operationsverstärker, Motor, Akku, Funkmodul, SDR. **Fertig:** Acht Vorlagen mit festem Messablauf.
- [ ] **M-11** Automatisch Parameter anpassen und mit zurückgehaltenen Messungen prüfen. **Fertig:** Anpass- und Prüfdaten sind nachweislich getrennt.
- [ ] **M-12** Gültigkeitsbereich speichern. **Fertig:** Außerhalb davon warnt FluxBench und senkt die Vertrauensstufe.
- [ ] **M-13** Seite pro Bauteil: Modell gegen Messung, Fehler, Rohdaten. **Fertig:** Öffentlich und verlinkbar.
- [ ] **M-14** Mehrere Exemplare messen. **Fertig:** Streuung ist bei V4-Modellen enthalten.

### Blindtests
- [ ] **M-20** Ablauf: Vorhersage speichern, Hash veröffentlichen, messen, vergleichen. **Fertig:** Technisch nicht nachträglich änderbar.
- [ ] **M-21** Öffentliche Trefferliste, auch mit den Fehlschlägen. **Fertig:** Läuft automatisch mit.
- [ ] **M-22** Fremde Labore einbinden, etwa Hochschulen und FabLabs. **Fertig:** Drei unabhängige Labore bestätigen dieselben Bauteile.

### Erste 25 Messpässe
- [ ] **M-30** 1N4148, eine Schottky-Diode, rote und weiße LED
- [ ] **M-31** 2N7002, ein Leistungs-NMOS, ein P-Kanal-MOSFET, BC547, BC557
- [ ] **M-32** Ein LDO, ein Abwärtswandler, zwei Operationsverstärker
- [ ] **M-33** Zwei Keramikkondensatoren (mit Kapazitätsverlust bei Gleichspannung), ein Elko, zwei Spulen (mit Sättigung)
- [ ] **M-34** Ein Li-Ion-Akku, ein Motortreiber, zwei Getriebemotoren
- [ ] **M-35** Ein SDR, zwei Funkmodule, ein SAW-Filter

**Tor 1:** 25 Messpässe, mindestens 20 Blindvorhersagen, 80 % davon innerhalb der angegebenen Unsicherheit.

---

## 6. Abschnitt 2: Funktechnik (2027)

Funk kommt zuerst, weil du dort schon am weitesten bist.

### Kern
- [ ] **R-01** Testkatalog gegen Theorie: AWGN, Rayleigh, Rician, Nakagami, BPSK bis 256-QAM, FSK, OFDM. **Fertig:** Läuft jede Nacht, Theorie liegt im 95-%-Intervall.
- [ ] **R-02** SNR, Es/N0 und Eb/N0 überall eindeutig. **Fertig:** Python und Studio liefern dieselben Werte.
- [ ] **R-03** Überlappende Nachbarsender richtig falten und filtern. **Fertig:** Ein Störer mit 0,7 MHz Abstand bei 1 MS/s erscheint mit richtiger Leistung.
- [ ] **R-04** Hardwarefehler: Phasenrauschen, IQ-Ungleichheit, Verstärker-Kompression mit Gedächtnis, Quantisierung, AGC. **Fertig:** Jeder Effekt einzeln gegen eine Formel oder Messung geprüft.
- [ ] **R-05** Tempo: mindestens 20 MS/s auf einem normalen Laptop für AWGN mit Taktfehler. **Fertig:** Messung in CI.

### Echte Geräte
- [ ] **R-10** Ein SDR vollständig vermessen. **Fertig:** Pegel und Rauschen bei neuen Aufnahmen auf ±2 dB.
- [ ] **R-11** Danach vier weitere SDR-Typen. **Fertig:** Jeweils Messpass V3.
- [ ] **R-12** Funkmodule für LoRa, BLE und Sub-GHz-FSK als Paketmodell: Empfangspegel zu Paketverlust. **Fertig:** Vorhergesagte Empfindlichkeit auf ±2 dB.
- [ ] **R-13** SoapySDR-Treiber: Dieselbe Software läuft auf simuliertem und echtem Gerät. **Fertig:** Ein GNU-Radio-Programm wechselt per Einstellung.

### Umgebung
- [ ] **R-20** Sionna RT anbinden. **Fertig:** Bürogeschoss mit Wänden erzeugt Kanäle für RF World.
- [ ] **R-21** Reale Räume messen: Büro, Flur, Halle, draußen. **Fertig:** Mittlere Abweichung des Pfadverlusts höchstens 6 dB.
- [ ] **R-22** Reichweitenplaner: Gerät, Antenne und Raum wählen, Paketverlust als Karte. **Fertig:** Blindtest mit 50 Punkten.
- [ ] **R-23** Antennen: Messdaten und Touchstone importieren, Einfluss von Gehäuse und Verstimmung. **Fertig:** Vergleich mit einer echten Antenne im Gehäuse.

### Für Teams
- [ ] **R-30** Modem-Prüfung in CI mit fertiger GitHub Action. **Fertig:** Fremdes Modem in unter 15 Zeilen, 1 dB Verlust wird erkannt.
- [ ] **R-31** Aufnahmen automatisch ausrichten und mit dem Modell vergleichen. **Fertig:** Restfehler unter 0,02 Samples und 5 Hz.
- [ ] **R-32** C++-, HDL- und GNU-Radio-Anschluss. **Fertig:** Je ein Beispiel läuft in CI.
- [ ] **R-33** Vorprüfung für Funkzulassung: Spektrumsmaske, Sendedauer, Leistung. **Fertig:** Klar als Vorprüfung gekennzeichnet, mit Messung verglichen.
- [ ] **R-34** Kaufberater Funk: Reichweite, Datenrate und Akkulaufzeit eingeben, passende Module mit Begründung. **Fertig:** Drei echte Kaufentscheidungen nachgestellt.

**Tor 2:** Drei fremde Funk-Teams nutzen FluxBench jede Woche. Mindestens eines hat dadurch einen echten Fehler gefunden.

---

## 7. Abschnitt 3: Elektronik (Mitte 2027 bis Ende 2028)

### Import ohne Schmerzen
- [ ] **E-01** KiCad-Projekte direkt laden, mit Originalnamen wie `+3V3` und `Net-(R1-Pad2)`. **Fertig:** 20 offene KiCad-Projekte laden ohne Änderung.
- [ ] **E-02** Zuordnung vom Bauteil zum Modell mit klarer Liste: gefunden, ähnlich, fehlt. **Fertig:** Nie wird ein Pin geraten.
- [ ] **E-03** LTspice-, danach Altium- und EasyEDA-Import. **Fertig:** Je zehn echte Projekte.
- [ ] **E-04** Teilschaltung simulieren statt der ganzen Platine. **Fertig:** Bereich markieren, Grenzen werden vorgeschlagen.

### Rechenkern
- [ ] **E-10** ngspice wird die Standard-Engine, der Browser-Solver bleibt für kleine Lernbeispiele. **Fertig:** Jede Ansicht zeigt, welche Engine rechnet.
- [ ] **E-11** Konvergenzhilfe mit verständlicher Ursache. **Fertig:** 95 von 100 Referenzschaltungen laufen ohne Handarbeit.
- [ ] **E-12** Alle Analysen: Arbeitspunkt, AC, Einschwingen, Rauschen, Temperatur, Toleranzen, Worst Case. **Fertig:** Gegen direktes ngspice geprüft.
- [ ] **E-13** Schaltregler schnell rechnen, mit gemittelten Modellen. **Fertig:** Regelkreis und Ausgangswelligkeit für fünf Wandler gegen Messung.
- [ ] **E-14** Digitale und analoge Teile koppeln. **Fertig:** PWM aus der Firmware steuert einen simulierten MOSFET.

### Bauteile
- [ ] **E-20** Modellverwaltung mit Quelle, Version, Lizenz und Vertrauensstufe. **Fertig:** Kein Modell ohne Herkunft.
- [ ] **E-21** Herstellermodelle vom Nutzer selbst laden lassen, wenn Weitergabe nicht erlaubt ist. **Fertig:** Ein Link und ein geführter Import.
- [ ] **E-22** Verschlüsselte Modelle erkennen und erklären, dazu offene Ersatzmodelle aus Datenblatt und Messung. **Fertig:** Zehn beliebte ICs haben einen offenen Ersatz.
- [ ] **E-23** Modell-Assistent: Datenblatt lesen, Modell vorschlagen, Kurven danebenlegen. **Fertig:** Ein Mensch bestätigt, die Stufe bleibt höchstens V1.
- [ ] **E-24** Reale Eigenschaften: Kapazitätsverlust bei Gleichspannung, Spulensättigung, Innenwiderstände, Alterung. **Fertig:** Als Standard aktiv.

### Fehler finden, bevor es raucht
- [ ] **E-30** Automatische Prüfung: Überspannung, Überstrom, Verlustleistung, falsche Pegel, offene Eingänge, fehlende Masse. **Fertig:** Findet 45 von 50 absichtlich eingebauten Fehlern bei höchstens fünf Fehlalarmen.
- [ ] **E-31** Belastungsübersicht pro Bauteil in Prozent des Grenzwerts. **Fertig:** Eine Tabelle pro Schaltung.
- [ ] **E-32** Einschalten, Ausschalten, Verpolung und Kurzschluss als fertige Szenarien. **Fertig:** Ein Klick für alle.
- [ ] **E-33** Temperatur: Verlustleistung zu Bauteiltemperatur. **Fertig:** Höchstens 10 °C Abweichung bei fünf gemessenen Platinen.

### Die Platine selbst
- [ ] **E-40** Leiterbahnen aus dem Layout übernehmen: Widerstand, Induktivität, Kapazität. **Fertig:** Spannungsabfall auf 10 % genau bei drei Platinen.
- [ ] **E-41** Impedanz mit Kupferdicke, koplanar, Stripline und differenziell. **Fertig:** Zehn Aufbauten auf 2 % gegen Feldsimulation.
- [ ] **E-42** Stromversorgungsnetz und Abblockkondensatoren. **Fertig:** Resonanzen gegen Messung mit dem Netzwerkanalysator.
- [ ] **E-43** openEMS für HF-Teile anbinden. **Fertig:** Filter und Antennenanpassung gegen Messung.
- [ ] **E-44** EMV-Hinweise, keine EMV-Zusage. **Fertig:** Vergleich mit drei realen Vorprüfungen.

### Kaufen und bauen
- [ ] **E-50** Stückliste mit Herstellernummern, Alternativen und Verfügbarkeit über Händlerschnittstellen. **Fertig:** Nur wenn deren Bedingungen das erlauben.
- [ ] **E-51** Alternative einsetzen und alle Prüfungen neu rechnen. **Fertig:** „Geht auch dieses Bauteil?“ mit einem Klick.
- [ ] **E-52** Messplan für das Labor: nur die Punkte, bei denen die Simulation unsicher ist. **Fertig:** Der Plan steuert die Messgeräte aus M-02.

**Tor 3:** Fünf fremde Platinen vor der Fertigung geprüft. Mindestens drei echte Fehler gefunden, höchstens ein wichtiger Fehler übersehen.

---

## 8. Abschnitt 4: Firmware (2028)

- [ ] **W-01** LabWired und Renode vergleichen: Chips, Genauigkeit, Lizenz, Kopplung. **Fertig:** Entscheidung mit einem Prototyp für beide.
- [ ] **W-02** Unveränderte Firmware für STM32, nRF52, RP2040 und ESP32 starten. **Fertig:** Je drei echte Projekte als ELF-Datei.
- [ ] **W-03** Pins koppeln: ADC liest die simulierte Spannung, PWM steuert die Schaltung. **Fertig:** Regler mit Firmware stimmt mit der Messung überein.
- [ ] **W-04** 50 häufige Sensoren und Bausteine auf Registerebene. **Fertig:** Originaltreiber laufen unverändert.
- [ ] **W-05** Fehler einspielen: Sensor weg, Bus hängt, Spannungseinbruch, Bitfehler. **Fertig:** Zehn Standardfehler pro Projekt.
- [ ] **W-06** Szenarien mit Erwartungen („bei 200 ms 40 °C, nach 50 ms muss D8 an sein“). **Fertig:** JSON und pytest, mit Zeitleiste im Fehlerfall.
- [ ] **W-07** Stromverbrauch und Akkulaufzeit aus Betriebszuständen. **Fertig:** Höchstens 15 % Abweichung über einen Tag.
- [ ] **W-08** GDB, serielle Konsole und Logikanalysator. **Fertig:** Anschluss an VS Code.
- [ ] **W-09** GitHub Action und GitLab-Vorlage. **Fertig:** Sicher bei fremden Pull Requests.
- [ ] **W-10** Zyklusgenauigkeit ehrlich angeben. **Fertig:** Zeitfehler pro Chip gemessen und angezeigt.

**Tor 4:** Zwei Firmware-Teams nutzen FluxBench als Pflichtprüfung für jeden Pull Request.

---

## 9. Abschnitt 5: Robotik (2028 bis 2029)

### Basis
- [ ] **B-01** MuJoCo (Apache-2.0) über die Engine-Schnittstelle aus F-21 anbinden, Newton und Gazebo danach prüfen. **Fertig:** Gleicher Lauf direkt in MuJoCo und über FluxBench ist bitgleich, Sichern und Wiederherstellen funktionieren. Die alte eigene Roboterphysik ist nur noch eine Lerndemo.
- [ ] **B-02** URDF und MJCF importieren, Masse und Trägheit prüfen. Testroboter aus MuJoCo Menagerie nehmen und die Lizenz jedes Modells einzeln speichern. **Fertig:** Fünf Roboter laden, mindestens zwei davon mit Rädern. Unmögliche Werte werden gemeldet, kein Modell ohne Lizenzangabe.
- [ ] **B-03** Ein Modell für Bauen, Verkabeln und Fahren. **Fertig:** Spurbreite ändern verändert Zeichnung, Kabel und Fahrverhalten.
- [ ] **B-04** ROS 2: Uhr, Gelenke, Odometrie, Sensoren, `ros2_control`. **Fertig:** Der Regler eines fremden Teams läuft ohne Codeänderung.

### Hier bist du besser als die Großen
- [ ] **B-10** Echte Antriebe: Motor, Getriebe, Spiel, Reibung, Erwärmung, Treiber, Strombegrenzung. **Fertig:** Drehzahl und Strom höchstens 10 % neben der Messung.
- [ ] **B-11** Echter Akku: Spannungseinbruch, Temperatur, Restladung. **Fertig:** Laufzeit höchstens 10 % daneben.
- [ ] **B-12** Kopplung: Radkraft wird Motorstrom, Motorstrom wird Spannungseinbruch, der wird Neustart. **Fertig:** Ein absichtlich zu kleiner Regler löst real und simuliert denselben Fehler aus.
- [ ] **B-13** Sensorfehler: Rauschen, Drift, Encoder-Auflösung, Verzögerung. **Fertig:** Statistik passt zu echten Aufnahmen.
- [ ] **B-14** Funk im Regelkreis: Position, Pegel, Paketverlust, Verzögerung. **Fertig:** Watchdog stoppt real und simuliert im selben Bereich.
- [ ] **B-15** Aus einer Testfahrt automatisch Parameter lernen. Zuerst `mujoco.sysid` nutzen, nichts Eigenes bauen. Motor, Akku und Funk kommen als eigene Modelle dazu. **Fertig:** Eine Fahrt zum Lernen, eine zweite wird mit höchstens 10 % Fehler vorhergesagt. Die Vertrauensbereiche der Parameter stehen im Messpass, nicht bestimmbare Parameter werden gemeldet.
- [ ] **B-16** Funkabriss-Test für Roboter mit KI in der Cloud: Verzögerung, Schwankung, Paketverlust und Totalausfall zwischen Roboter und Gehirn. Zuerst mit einem einfachen Ersatz-Gehirn ohne Cloud, danach mit Gemini Robotics ER 2. **Fertig:** In 1.000 zufälligen Ausfällen stoppt der Roboter immer innerhalb der festgelegten Zeit und Strecke. Jeder Lauf ist mit Seed wiederholbar, alte Befehle werden nach dem Ausfall nicht mehr ausgeführt.

### Für Teams
- [ ] **B-20** Auslegung vor dem Kauf: Gewicht, Steigung, Tempo und Laufzeit eingeben, passende Motoren, Akkus und Treiber mit Begründung. **Fertig:** Drei reale Roboter nachgerechnet.
- [ ] **B-21** Tausende Varianten parallel testen: Reibung, Last, Akkustand, Funk. Erst auf der CPU, MuJoCo Warp nur, wenn eine NVIDIA-GPU da ist und die Zeit wirklich fehlt. **Fertig:** Bericht mit den schlimmsten Fällen. Eine Stichprobe stimmt zwischen CPU und GPU innerhalb festgelegter Grenzen überein.
- [ ] **B-22** MCAP und rosbag importieren und mit der Simulation überlagern. **Fertig:** Abweichungen sind markiert.
- [ ] **B-23** Arm mit sechs Achsen: Momente, Ströme, Erwärmung. **Fertig:** Vergleich mit einem echten Arm.
- [ ] **B-24** Kamera, Lidar und Greifen nur über Isaac oder Gazebo. **Fertig:** Eine funktionierende Anbindung, kein eigener Renderer.

### FluxBot One
- [ ] **B-30** Entwerfen, vorhersagen, bauen, messen. **Fertig:** 20 Blindvorhersagen, mindestens 16 Treffer.
- [ ] **B-31** Bauplan, Messdaten und Videos veröffentlichen. **Fertig:** Eine fremde Person baut ihn nach und bekommt ähnliche Ergebnisse.

**Tor 5:** Zwei Robotik-Firmen haben Antrieb, Akku oder Funk mit FluxBench ausgewählt, bevor sie gekauft haben.

---

## 10. Abschnitt 6: Ein System statt vier Werkzeuge (2029)

- [ ] **S-01** Kopplung stabil und schnell: jede Engine mit eigenem Zeitschritt. **Fertig:** Halber Zeitschritt ändert das Ergebnis um höchstens 1 %.
- [ ] **S-02** Genauigkeit wählbar: schnell, normal, genau. **Fertig:** Unterschied zwischen den Stufen wird angezeigt.
- [ ] **S-03** Unsicherheit durch das ganze System rechnen. **Fertig:** 95-%-Bereich enthält 90 bis 98 % der Messungen.
- [ ] **S-04** Ursachensuche: „Neustart, weil Spannung bei 2,41 s unter 2,7 V fiel, weil Motor links blockierte.“ **Fertig:** Richtige Ursache in 16 von 20 Testfällen.
- [ ] **S-05** Anforderungen mit Tests verbinden. **Fertig:** Jede Anforderung zeigt Status, Beleg und Vertrauensstufe.
- [ ] **S-06** Kaufbericht: kaufen, nicht kaufen, erst messen. **Fertig:** Ein Einkäufer versteht ihn ohne Erklärung.
- [ ] **S-07** Laborabgleich: gleiche Ansicht für Simulation und echtes Oszilloskop. **Fertig:** Kurven liegen automatisch übereinander.
- [ ] **S-08** KI-Assistent, der Entwürfe vorschlägt, simuliert und verwirft. **Fertig:** Jede Aussage verweist auf einen Lauf, keine Zahl ohne Beleg.
- [ ] **S-09** „Schaffe ich das?“ als Werkzeug für KI-Agenten: Aufgabe rein, Antwort ja, nein oder unsicher, mit Grenzwert, Begründung und Vertrauensstufe. Läuft ohne bestimmten KI-Anbieter. **Fertig:** Bei 50 bekannten Fällen kein falsches Ja. Fehlt ein Modell, lautet die Antwort „unsicher“. Das Werkzeug gibt keine Bewegung frei, Schutzfunktionen bleiben im Roboter.
- [ ] **S-10** Foto gegen Schaltplan: Verdächtige Unterschiede zwischen echtem Aufbau und Projekt markieren. **Fertig:** Findet 16 von 20 absichtlichen Verdrahtungsfehlern. Die Anzeige lautet immer „Hinweis, bitte prüfen“, nie „geprüft“.

**Tor 6:** Ein komplettes fremdes Gerät mit Schaltung, Firmware und Funk wird vor dem Bau richtig vorhergesagt.

---

## 11. Abschnitt 7: Bedienung (durchgehend)

- [ ] **U-01** Startseite mit einer Frage: „Was willst du vor dem Kauf wissen?“ **Fertig:** Drei Wege: Elektronik, Robotik, Funk.
- [ ] **U-02** Erster nützlicher Befund für das eigene Projekt in 15 Minuten. **Fertig:** Fünf fremde Personen schaffen es ohne Hilfe.
- [ ] **U-03** Vertrauensstufe an jeder Zahl und jeder Kurve. **Fertig:** Keine Ausnahme.
- [ ] **U-04** Fehlermeldungen: Was ist los, warum, was tun. **Fertig:** Keine rohen Programmtexte mehr.
- [ ] **U-05** Rückgängig, Speichern und Wiederherstellen überall gleich. **Fertig:** Absturztest ohne Datenverlust.
- [ ] **U-06** Jeder Button wird automatisch getestet. **Fertig:** Chromium, Firefox und Safari in CI.
- [ ] **U-07** Bedienung mit Tastatur, Screenreader und auf kleinen Bildschirmen. **Fertig:** Externe Prüfung.
- [ ] **U-08** Varianten vergleichen und Änderungen zeigen. **Fertig:** Funktioniert mit Git.
- [ ] **U-09** Kommentare und Freigaben im Team. **Fertig:** Erst bauen, wenn drei Teams danach fragen.
- [ ] **U-10** Anleitungen aus echten Aufgaben, jede läuft als Test. **Fertig:** Keine veraltete Anleitung in CI möglich.

---

## 12. Abschnitt 8: Bereit für Firmen (ab 2028)

- [ ] **C-01** Stabile Versionen mit zwei Jahren Pflege und garantiert ladbaren Projekten.
- [ ] **C-02** Installation ohne Internet und auf eigenen Servern.
- [ ] **C-03** Windows, macOS und Linux gleichwertig.
- [ ] **C-04** Externe Sicherheitsprüfung, Meldeweg und Stückliste der Software.
- [ ] **C-05** Anmeldung über das Firmenkonto, Rollen und Protokoll. Erst bei zahlendem Bedarf.
- [ ] **C-06** Projektdaten bleiben standardmäßig lokal. Keine Nutzungsdaten ohne Zustimmung.
- [ ] **C-07** Prüfberichte als PDF, mit Versionen, Hashes und Unsicherheit.
- [ ] **C-08** Validierungspaket, mit dem eine Firma das Tool selbst freigeben kann.
- [ ] **C-09** Support mit klaren Antwortzeiten.
- [ ] **C-10** Mindestens zwei weitere Menschen mit Schreibrechten und Wissen. Kein Tool darf an einer Person hängen.

Jeder Punkt gilt als fertig, wenn eine echte Firma ihn abgenommen hat.

---

## 13. Abschnitt 9: Nummer 1 werden (2029 bis 2030)

- [ ] **N-01** Offener Vergleichstest für Simulatoren: 100 reale Schaltungen, Roboter und Funkstrecken mit Messdaten. **Fertig:** Auch Konkurrenten können teilnehmen und dich schlagen.
- [ ] **N-02** Erweiterungen und Modelle von anderen, mit automatischer Prüfung. **Fertig:** 50 fremde Beiträge.
- [ ] **N-03** Hersteller liefern Messpässe selbst. **Fertig:** Drei Hersteller.
- [ ] **N-04** Hochschulen lehren damit. **Fertig:** Zehn Kurse.
- [ ] **N-05** Wissenschaftliche Veröffentlichung zu Messpass und gekoppelter Simulation. **Fertig:** Begutachtet angenommen.
- [ ] **N-06** Zehn Fallstudien mit Zahlen: gesparte Käufe, Platinenrunden und Labortage. **Fertig:** Von den Firmen freigegeben.
- [ ] **N-07** Tragfähiges Einkommen: Support, private Modellbibliotheken, Messdienst, gehostete Läufe. **Fertig:** Laufende Kosten und mindestens eine Stelle sind gedeckt.

**Tor 7:** In unabhängigen Vergleichen ist FluxBench das genaueste Werkzeug für gekoppelte Geräte aus Schaltung, Firmware, Antrieb und Funk. **Das ist die Nummer 1, die du wirklich erreichen kannst.**

---

## 14. Was wann läuft

| Zeitraum | Schwerpunkt | Parallel |
|---|---|---|
| Q1 2027 | Fundament, Gespräche | Messlabor aufbauen |
| Q2 2027 | Funk-Kern, erstes SDR vermessen | Bauteile messen, ngspice-Anbindung |
| Q3 2027 | Modem-Prüfung für Teams | KiCad-Import |
| Q4 2027 | Räume und Reichweite, **Tor 1 und 2** | Automatische Schaltungsprüfung |
| H1 2028 | Elektronik: Modelle, Wandler, Temperatur | Firmware-Engine |
| H2 2028 | Platinenlayout, **Tor 3 und 4** | FluxBot One bauen, ROS 2 |
| H1 2029 | Antriebe, Akku, Funk im Regelkreis | Kopplung |
| H2 2029 | Ganze Geräte, **Tor 5 und 6** | Firmenfunktionen |
| 2030 | Vergleichstest, Partner, **Tor 7** | Pflege und Skalierung |

**Der Code ist nicht der Engpass.** Mit parallelen Agenten kann vieles deutlich früher fertig sein. Langsam bleiben Messungen, Vertrauen, echte Nutzer und deine Aufmerksamkeit. Plane zuerst diese vier.

### Arbeitsteilung

| Agenten | Du | Andere Menschen |
|---|---|---|
| Anbindungen, Importe, Tests, Doku, Klick-Tests, Modellanpassung | Richtung, Rechte, Messaufbau, Gespräche, Abnahme der Tore | Blindtests, zweite Messlabore, fachliche Prüfung, Pilotprojekte |

### Wochenrhythmus
1. Montag: drei Aufgaben und ihre Abnahmetests festlegen
2. Unter der Woche: Agenten bauen, andere Agenten prüfen
3. Eine Messung oder Blindvorhersage pro Woche
4. Freitag: nur zusammenführen, was grün und unabhängig geprüft ist
5. Einmal im Monat: ein echter Nutzer schaut drauf, du sagst dabei nichts

---

## 15. Wann du umsteuern solltest

| Signal | Was du dann tust |
|---|---|
| Nach zehn Gesprächen nennt niemand das Problem von selbst | Zielgruppe oder Versprechen ändern |
| Tor 1 nach neun Monaten zu | Weniger Bauteiltypen, besser messen |
| Tor 2 bis Ende 2027 zu | Elektronik und Robotik nicht starten, Funk schärfen |
| Eine fremde Engine löst deinen Teil besser | Anbinden statt konkurrieren |
| Du arbeitest drei Monate ohne einen echten Nutzer | Alle neuen Features stoppen |
| Es macht keinen Spaß mehr | Funk-Teil sauber fertigstellen und den Rest abgeben. Das wäre trotzdem ein Erfolg. |

## 16. Nicht selbst bauen

Schaltplan- und Platineneditor, SPICE-Kern, Prozessor-Emulator, Starrkörper-Physik, Raytracer, 3D-Feldlöser, CAD, Waveform-Viewer, 5G-Stack, soziales Netzwerk, eigene Roboter-KI und deren Trainingsdaten.

---

## 17. Die ersten 30 Tage

- [ ] **Tag 1 bis 3:** F-01, F-02, F-03. Danach `feature/company-pilot-correctness` erneut testen lassen und zusammenführen.
- [ ] **Tag 4 bis 7:** F-04, F-05, F-06. Rechtefrage aus F-10 anstoßen.
- [ ] **Woche 2:** Zehn Personen für F-30 anschreiben. F-20 als Entwurf auf zwei Seiten.
- [ ] **Woche 3:** M-01 und M-02. **Eine 1N4148 komplett durchziehen:** vorhersagen, messen, anpassen, Messpass veröffentlichen.
- [ ] **Woche 4:** F-21 mit ngspice. Fünf Gespräche geführt. Plan anhand der Antworten ändern.

**Der wichtigste Schritt ist die 1N4148.** Heute lehnt FluxBench ihr Standardmodell ab. Wenn du in vier Wochen zeigen kannst „vorhergesagt, gemessen, so groß ist der Fehler“, hast du den Kern des ganzen Plans einmal bewiesen, mit einer einzigen Diode.

---

## Quellen zum Marktüberblick

- BetterSPICE: https://www.cnx-software.com/2026/12/04/betterspice-an-open-source-circuit-editor-and-simulator-with-mcu-code-support/
- LabWired: https://www.cnx-software.com/2026/11/10/labwired-allows-engineers-to-test-compiled-firmware-on-simulated-mcu-boards-cpu-and-peripherals
- Renode mit STM32 bei ArduPilot: https://ardupilot.org/dev/docs/renode-emulation.html
- Wokwi bei Espressif: https://docs.espressif.com/projects/esp-idf/en/stable/esp32/third-party-tools/wokwi.html
- Newton: https://developer.nvidia.com/newton-physics
- Sionna: https://github.com/NVlabs/sionna
- Flux.ai-Simulation: https://www.flux.ai/p/blog/simulate-circuits-with-a-prompt
- FMI 3.0: https://fmi-standard.org/docs/3.0
- MuJoCo: https://github.com/google-deepmind/mujoco
- Parameter aus Messdaten mit `mujoco.sysid`: https://github.com/google-deepmind/mujoco/tree/main/python/mujoco/sysid
- MuJoCo Menagerie: https://github.com/google-deepmind/mujoco_menagerie
- MuJoCo Warp: https://github.com/google-deepmind/mujoco_warp
- Gemini Robotics ER: https://ai.google.dev/gemini-api/docs/robotics-overview
- Verschlüsselte TI-Modelle: https://e2e.ti.com/support/tools/sim-hw-system-design/f/234/t/692613

LTspice, PSpice, GNU Radio, MATLAB, Gazebo und Isaac Sim sind aus allgemeinem Wissen eingeordnet und wurden für diesen Plan nicht einzeln getestet.
