# OpenHockey

Open-Source-Plattform für Eishockey-Vereine. Konzept: `docs/`. M0-Plan: `docs/M0-Plan.md`.

## Entwickeln
Voraussetzungen: Node 22, pnpm, PostgreSQL 16 (oder Docker).

```bash
pnpm install
export DATABASE_URL=postgres://oh:oh@localhost:5432/openhockey
pnpm --filter @openhockey/db migrate
pnpm --filter @openhockey/db seed     # Dummy-Verein, Passwort aller Nutzer: dummy-passwort
APP_SECRET=mindestens-16-zeichen pnpm --filter @openhockey/api dev   # Mails erscheinen im Log
pnpm --filter @openhockey/web dev
pnpm test
```

Dummy-Logins: `admin@dummy.test`, `kader@dummy.test`, `trainer@dummy.test`, `manager@dummy.test`, `eltern@dummy.test` (zwei Kinder in zwei Teams).

## Betrieb mit Docker Compose
`cp .env.example .env`, Werte setzen, `docker compose up --build`. Web auf Port 3000, API-Doku auf `:3001/api/docs`.
Der Seed läuft nie automatisch und ist in Produktion gesperrt.

## Anmeldung
Better Auth (E-Mail und Passwort, mind. 10 Zeichen, Passwort-vergessen per Mail). Es gibt keine offene Registrierung: Konten legt ein Admin an (Oberfläche folgt in M1; bis dahin über den Seed). In Produktion ist `SMTP_URL` Pflicht.
