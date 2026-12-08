// Genera las claves del modo contingencia.
//
//   node scripts/generar-claves-contingencia.js
//
// - Clave pública Ed25519 -> printer-connector/contingencia-clave-publica.pem
//   (va dentro del conector; con ella cada PC verifica que la configuración del
//   día fue generada por el sistema).
// - Clave privada Ed25519 y secreto de registros -> se imprimen en pantalla para
//   copiarlos a Vercel (Project Settings > Environment Variables) y al .env local:
//     CONTINGENCIA_PRIVATE_KEY=...   (PEM en base64, una sola línea)
//     CONTINGENCIA_SECRET=...
//
// Si se regeneran las claves, hay que volver a generar el instalador del
// conector y reinstalarlo en cada PC.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const publicPem = publicKey.export({ type: 'spki', format: 'pem' });
const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' });
const secret = crypto.randomBytes(32).toString('hex');

const destino = path.resolve('printer-connector/contingencia-clave-publica.pem');
fs.writeFileSync(destino, publicPem);

console.log(`Clave pública guardada en ${destino}\n`);
console.log('Agrega estas variables en Vercel y en tu .env (NO las subas a git):\n');
console.log(`CONTINGENCIA_PRIVATE_KEY=${Buffer.from(privatePem).toString('base64')}`);
console.log(`CONTINGENCIA_SECRET=${secret}`);
