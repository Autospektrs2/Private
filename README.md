# Daybook

A small app for the iPhone home screen: daily tasks, income and expenses, and a monthly spending analysis.

It is a web app with no build step and no server. All data stays in the browser's storage on the device.

## Files

- `index.html` – the app shell (home-screen and offline setup)
- `app.js` – all logic and screens
- `app.css` – styling, light and dark
- `receipt.js`, `vendor/tesseract/` – receipt scanning, done on the device
- `sync.js`, `supabase.sql` – optional sharing between phones through an encrypted row in a Supabase database
- `sw.js`, `manifest.webmanifest`, `icons/` – offline support and home-screen icon
- `preview.html` – the same app wrapped for the hosted preview page

## Running it

Serve the folder over HTTPS from any static host, open it in Safari on the iPhone, then Share → Add to Home Screen.

Locally: `python3 -m http.server` and open `http://localhost:8000`.
