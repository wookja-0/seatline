import { Inject, Injectable } from '@nestjs/common';
import nodemailer, { type Transporter } from 'nodemailer';
import { CONFIG, Config } from '../config';
import type { MailType } from './decide';
import type { Rendered } from './render';

export interface Mailer {
  send(to: string, mail: Rendered, type: MailType, eventId: string): Promise<string>;
}

// SMTP(Mailpit, 메시 밖 평문). 헤더 X-Seatline-Event-Id, X-Seatline-Mail
@Injectable()
export class SmtpMailer implements Mailer {
  private transport: Transporter;
  constructor(@Inject(CONFIG) private readonly config: Config) {
    this.transport = nodemailer.createTransport({
      host: config.smtpHost,
      port: config.smtpPort,
      secure: false,
      ignoreTLS: true,
      connectionTimeout: 3000,
      greetingTimeout: 3000,
      socketTimeout: 5000,
    });
  }

  async send(to: string, mail: Rendered, type: MailType, eventId: string): Promise<string> {
    const info = await this.transport.sendMail({
      from: this.config.smtpFrom,
      to,
      subject: mail.subject,
      html: mail.html,
      text: mail.text,
      headers: { 'X-Seatline-Event-Id': eventId, 'X-Seatline-Mail': type },
    });
    return info.messageId;
  }
}
