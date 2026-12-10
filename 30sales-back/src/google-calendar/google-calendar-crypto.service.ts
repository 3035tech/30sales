import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { env } from '../config/env';

type EncryptedSecret = { ciphertext: string; iv: string; authTag: string };

@Injectable()
export class GoogleCalendarCryptoService {
  encrypt(organizationId: string, userId: string, secret: string): EncryptedSecret {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key(), iv);
    cipher.setAAD(Buffer.from(`${organizationId}:${userId}:google-calendar`));
    const ciphertext = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
    return { ciphertext: ciphertext.toString('base64'), iv: iv.toString('base64'), authTag: cipher.getAuthTag().toString('base64') };
  }

  decrypt(organizationId: string, userId: string, encrypted: EncryptedSecret): string {
    const decipher = createDecipheriv('aes-256-gcm', this.key(), Buffer.from(encrypted.iv, 'base64'));
    decipher.setAAD(Buffer.from(`${organizationId}:${userId}:google-calendar`));
    decipher.setAuthTag(Buffer.from(encrypted.authTag, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(encrypted.ciphertext, 'base64')), decipher.final()]).toString('utf8');
  }

  private key(): Buffer {
    const encoded = env.CHANNEL_CREDENTIALS_ENCRYPTION_KEY;
    if (!encoded) throw new ServiceUnavailableException({ code: 'GOOGLE_TOKEN_ENCRYPTION_UNAVAILABLE', message: 'Google connection encryption is not configured.' });
    const key = Buffer.from(encoded, 'base64');
    if (key.length !== 32 || key.toString('base64').replace(/=+$/, '') !== encoded.replace(/=+$/, '')) throw new ServiceUnavailableException({ code: 'GOOGLE_TOKEN_ENCRYPTION_UNAVAILABLE', message: 'Google connection encryption is not configured correctly.' });
    return key;
  }
}
