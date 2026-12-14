# Bandkalender – Evil Dick

Terminfindung für die Band: Jeder Musiker trägt ein, wann er kann (grün) oder nicht kann (rot).
Die App zeigt, wann alle können („Match“ → Probe), und Boris legt Sondertermine (Gigs) an.

- Ansichten: 3 Monate (mit Füllstand 8–24 Uhr) und Jahr (Gig / PR).
- Paulette ist optional: zählt nicht für den Match.
- Persönliche Links: Jeder Musiker kann nur für sich eintragen. Boris (Master-Link) kann alles.
- Nach jeder Änderung: fertiger Hinweistext für die WhatsApp-Gruppe.
- Daten: `data.json` und `keys.json` im Azure-Blob-Container (keine Datenbank).

## Einstellungen in Azure (Static Web App → Umgebungsvariablen)

| Name | Inhalt |
|---|---|
| `STORE_URL` | SAS-URL des Containers `bandkalender` (Lesen, Hinzufügen, Erstellen, Schreiben, Auflisten) |
| `MASTER_KEY` | geheimer Schlüssel für Boris (mind. 16 Zeichen, nur Buchstaben, Ziffern, `-` und `_`) |

Master-Link: `https://<adresse>/?k=<MASTER_KEY>` – einmal öffnen, danach merkt sich das Gerät den Zugang.
Die Links der Musiker stehen in der Master-App unter „Master: Boris ▾“.

Veröffentlichung: automatisch über GitHub Actions nach Azure Static Web Apps (Free-Plan).
