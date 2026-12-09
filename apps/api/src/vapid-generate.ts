import * as webpush from "web-push";

// Gibt ein VAPID-Schlüsselpaar für .env aus. Schlüssel gehören zur Instanz; ein Wechsel macht alle Push-Abos ungültig.
const k = webpush.generateVAPIDKeys();
console.log(`VAPID_PUBLIC_KEY=${k.publicKey}\nVAPID_PRIVATE_KEY=${k.privateKey}\nVAPID_SUBJECT=mailto:admin@example.org`);
