# Spoolman Rollen-editie installeren op Umbrel met Portainer

Je Umbrel haalt de broncode van GitHub en bouwt de app zelf. Deze versie draait naast een
bestaande Spoolman, met een eigen lege database op een eigen poort.

## Nodig

- De app **Portainer** uit de Umbrel App Store
- Een Umbrel met internetverbinding (voor het bouwen en voor de kleurenlijsten)
- Poort **7913** vrij, of een andere poort naar keuze

## Installeren

1. Open Portainer en ga links naar **Sources → Add new**. Kies een Git-repository en vul in:

   | Veld | Waarde |
   |---|---|
   | Source name | `spoolman-rollen` |
   | Repository URL | `https://github.com/rcaljouw/Spoolman` |
   | Authentication | **uit** (de repository is openbaar, een token is niet nodig) |

2. Kies de omgeving (meestal **local** of **primary**) en ga naar **Stacks → Add stack**.
3. Naam: `spoolman-rollen`. Houd deze naam aan: je gegevens zijn eraan gekoppeld.
4. Kies **Git repository**, selecteer de source `spoolman-rollen` en vul in:

   | Veld | Waarde |
   |---|---|
   | Repository reference | `refs/heads/filament-invoer` |
   | Compose path | `deploy/portainer-compose.yml` |

   Oudere Portainer-versies hebben geen *Sources*: daar vul je de repository-URL hier in.
5. Alleen als poort 7913 bezet is: voeg onder **Environment variables** toe
   `SPOOLMAN_PUBLIC_PORT` met een vrij poortnummer.
6. Klik op **Deploy the stack**. De eerste keer duurt langer, omdat alles gebouwd wordt.
   Laat het venster open.
7. Open `http://umbrel.local:7913`. Werkt die naam niet, gebruik dan het IP-adres van je Umbrel.

### Controleren

- Onderaan de pagina staat `Spoolman v0.27.1+rollen.1.4.0`.
- Onder **Rol toevoegen** zie je bij Bambu Lab types en kleuren. Is de lijst nog leeg, ververs
  dan na een minuut.
- Typ `11401` in **Code of SKU**: PLA Matte, Desert Tan wordt gekozen.
- Staat de interface in het Engels? Kies **Settings → Language → Nederlands**.

## Bijwerken

1. Portainer → **Stacks → spoolman-rollen**.
2. Klik op **Pull and redeploy** en bevestig.

Je rollen blijven bewaard. Wil je op één vaste versie blijven, maak dan op GitHub een release met een
tag (bijvoorbeeld `rollen-1.4.0`) en vul bij *Repository reference* `refs/tags/rollen-1.4.0` in.

## Gegevens en back-up

- De database staat in een *named volume*. Umbrel adviseert dit: gewone mappen (*bind mounts*)
  gaan verloren als Portainer herstart of wordt bijgewerkt.
- **Verwijder nooit het volume** `spoolman-rollen_spoolman_rollen_data`; daarin staan al je rollen.
- Spoolman maakt elke nacht zelf een back-up, maar in hetzelfde volume. Bewaar daarom af en toe
  een kopie buiten de Umbrel:
  - `http://umbrel.local:7913/api/v1/export/spools?fmt=csv`
  - `http://umbrel.local:7913/api/v1/export/filaments?fmt=csv`

## Dagelijks gebruik

| Wat | Hoe |
|---|---|
| Bambu-rol toevoegen | Typ de code (`11401`) of de SKU (`A01-Y3-1.75-1000-SPLFREE`). Bij `SPLFREE` staat navulling al goed. |
| Rol van een ander merk | Kies leverancier, type en kleur. Typ je vooraf de productcode en druk je op Enter, dan wordt die onthouden. |
| Kleine rol (250 g) | Kies het gewicht bij **Filament per rol** en vul één keer het gewicht van de lege spoel in. |
| Locatie vastleggen | Kies bij **Rol toevoegen** een locatie of maak een nieuwe, bijvoorbeeld `Rek A1`. De keuze blijft staan, zodat je plank voor plank kunt invoeren. |
| Rol zoeken op plank | **Voorraad** → kies de plank bij **Locatie**. |
| Aangebroken rol invoeren | Kies **Met spoel**, weeg de rol met spoel en al en vul dat in bij **Aangebroken rol**. |
| Navulling opzetten | **Voorraad** → type → kleur → rol → **Op spoel zetten**. |
| Rol in de AMS zetten | **Printer** → **Rol plaatsen** bij het juiste vak. Bij een navulling kies je meteen de spoel. |
| Verbruik bijwerken | **Printer** → **Print afboeken** (grammen uit Bambu Studio) of **Wegen** (rol met spoel op de weegschaal). |
| Vergissing | **Ongedaan maken** draait de laatste wijziging op het scherm **Printer** terug. |
| Rol op | **Printer** → **Leeg**, of open de rol → **Rol is leeg**. Kies of je de spoel bewaart. Archiveren gaat vanzelf. |

De knop **Add spools** rechtsboven is het oorspronkelijke formulier. Rollen die je daar invoert,
krijgen geen status en staan in het overzicht als "zonder status".

## Problemen

| Melding of verschijnsel | Oplossing |
|---|---|
| `port is already allocated` of `address already in use` | Kies een andere poort met `SPOOLMAN_PUBLIC_PORT`. |
| `Dockerfile` of `context` niet gevonden | Controleer het *Compose path*, en kies **Git repository**, niet *Web editor*. |
| Deploy stopt met een time-out | Bekijk onder **Containers** of de app toch draait. Zo niet, klik nogmaals op Deploy: afgeronde stappen worden hergebruikt. |
| `no space left on device` | Portainer → **Images** → ongebruikte images verwijderen. |
| Geen types bij Bambu Lab | De Umbrel moet `donkie.github.io` kunnen bereiken. Bekijk **Containers → Logs**. |

## Terug naar je oude Spoolman

Stop de stack `spoolman-rollen`. Je oude installatie is niet gewijzigd.
