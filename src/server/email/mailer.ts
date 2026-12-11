import nodemailer from 'nodemailer';
import type { SmtpSecurity } from './settings.js';

export interface SmtpConfig {
  host: string;
  port: number;
  security: SmtpSecurity;
  user: string;
  password: string | null;
}

export interface OutgoingEmail {
  from: string;
  to: string[];
  subject: string;
  html: string;
  text: string;
}

/** Sends email. Replaced in tests. */
export interface Mailer {
  send(smtp: SmtpConfig, message: OutgoingEmail): Promise<void>;
}

export const smtpMailer: Mailer = {
  async send(smtp, message) {
    const transport = nodemailer.createTransport({
      host: smtp.host,
      port: smtp.port,
      // tls: encrypted from the first byte. starttls: must upgrade, or fail.
      // none: plain unless the server offers STARTTLS.
      secure: smtp.security === 'tls',
      requireTLS: smtp.security === 'starttls',
      auth: smtp.user ? { user: smtp.user, pass: smtp.password ?? '' } : undefined,
      connectionTimeout: 15_000,
      greetingTimeout: 15_000,
      socketTimeout: 30_000,
      // Never read files or URLs named in a message: everything is built here.
      disableFileAccess: true,
      disableUrlAccess: true,
    });
    try {
      await transport.sendMail({ ...message, to: message.to.join(', ') });
    } finally {
      transport.close();
    }
  },
};

/** An SMTP error in words for the settings screen, without the password or the whole server dialogue. */
export function describeSmtpError(err: unknown): string {
  const e = err as { code?: string; responseCode?: number; response?: string; message?: string };
  switch (e.code) {
    case 'EAUTH':
      return 'The mail server refused the user name or password.';
    case 'ECONNREFUSED':
      return 'The mail server refused the connection. Check the server name and port.';
    case 'ENOTFOUND':
    case 'EDNS':
      return "The mail server's name could not be found. Check the SMTP server.";
    case 'ETIMEDOUT':
    case 'ECONNECTION':
    case 'ESOCKET': {
      const tls = /wrong version number|ssl|tls|certificate/i.test(e.message ?? '');
      return tls
        ? `Could not set up encryption with the mail server (${firstLine(e.message)}). Check that the encryption setting matches the port: SSL/TLS for 465, STARTTLS for 587.`
        : `Could not reach the mail server (${firstLine(e.message)}). Check the server name, port and encryption.`;
    }
    case 'EENVELOPE':
      return `The mail server refused a sender or recipient: ${firstLine(e.response ?? e.message)}`;
    default:
      return `Sending failed: ${firstLine(e.response ?? e.message ?? String(err))}`;
  }
}

const firstLine = (s: string | undefined) => (s ?? '').split('\n', 1)[0]!.slice(0, 300);
