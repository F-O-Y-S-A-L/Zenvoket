import nodemailer, { type Transporter } from 'nodemailer';
import { config, logger } from './config.ts';

export interface CapturedEmail {
  to: string;
  subject: string;
  text: string;
  html: string;
  sentAt: string;
}

const capturedOutbox: CapturedEmail[] = [];

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderRegistrationOtpEmail(params: {
  name: string;
  otp: string;
  expiryMinutes: number;
}): { subject: string; text: string; html: string } {
  const safeName = escapeHtml(params.name.trim() || 'there');
  const safeOtp = escapeHtml(params.otp);
  const mins = params.expiryMinutes;
  const subject = `Your HookRelay verification code: ${params.otp}`;

  const text = [
    `Hi ${params.name.trim() || 'there'},`,
    '',
    'Complete your HookRelay registration by entering this 6-digit verification code:',
    '',
    `    ${params.otp}`,
    '',
    `This code expires in ${mins} minutes.`,
    '',
    'Security notice: Never share this verification code with anyone. HookRelay staff will never ask you for your code.',
    'If you did not request a HookRelay account, you can safely ignore this email.',
  ].join('\n');

  const html = `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:24px;background-color:#09090B;color:#FAFAFA;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;margin:0 auto;background-color:#101014;border:1px solid #27272A;border-radius:12px;overflow:hidden;">
      <tr>
        <td style="padding:24px 28px;border-bottom:1px solid #27272A;">
          <span style="font-size:16px;font-weight:700;letter-spacing:-0.02em;color:#FAFAFA;">HookRelay</span>
          <span style="display:inline-block;margin-left:8px;font-size:12px;color:#A1A1AA;">Account Verification</span>
        </td>
      </tr>
      <tr>
        <td style="padding:28px;">
          <p style="margin:0 0 14px;font-size:15px;line-height:1.5;color:#E4E4E7;">Hi ${safeName},</p>
          <p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#A1A1AA;">
            Enter the following 6-digit verification code to verify your email address and activate your HookRelay workspace:
          </p>
          <div style="margin:0 0 20px;padding:18px 20px;background-color:#09090B;border:1px solid #27272A;border-radius:10px;text-align:center;">
            <span style="font-family:'JetBrains Mono',SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:30px;font-weight:700;letter-spacing:0.32em;color:#FAFAFA;">${safeOtp}</span>
          </div>
          <p style="margin:0 0 16px;font-size:13px;line-height:1.5;color:#D4D4D8;">
            <strong>Expires in ${mins} minutes.</strong> Your account is only created after this code is verified.
          </p>
          <div style="padding:12px 14px;border:1px solid #3F3F46;background-color:#18181B;border-radius:8px;font-size:12px;line-height:1.5;color:#A1A1AA;">
            <strong style="color:#F59E0B;">Security notice:</strong> Do not share this code with anyone. HookRelay support will never ask for your verification code. If you did not initiate this sign-up, please ignore this email.
          </div>
        </td>
      </tr>
      <tr>
        <td style="padding:16px 28px;border-top:1px solid #27272A;font-size:11px;color:#71717A;">
          HookRelay Webhook Infrastructure Platform
        </td>
      </tr>
    </table>
  </body>
</html>`;

  return { subject, text, html };
}

logger.info(
  {
    smtpHostConfigured: Boolean(config.smtpHost),
    smtpUserConfigured: Boolean(config.smtpUser),
    smtpPassConfigured: Boolean(config.smtpPass),
    nodeEnv: config.nodeEnv,
  },
  'Email transport configuration check',
);

class HookRelayEmailService {
  private transporter: Transporter | null = null;

  private getTransporter(): Transporter {
    if (this.transporter) return this.transporter;
    if (config.smtpHost) {
      this.transporter = nodemailer.createTransport({
        host: config.smtpHost,
        port: config.smtpPort,
        secure: config.smtpSecure,
        auth: config.smtpUser
          ? {
              user: config.smtpUser,
              pass: config.smtpPass,
            }
          : undefined,
      });
      return this.transporter;
    }

    if (config.isProd) {
      throw new Error('SMTP_HOST is not configured for production email delivery');
    }

    this.transporter = nodemailer.createTransport({ jsonTransport: true });
    return this.transporter;
  }

  async sendRegistrationOtpEmail(params: {
    to: string;
    name: string;
    otp: string;
    expiryMinutes?: number;
  }): Promise<void> {
    const expiryMinutes = params.expiryMinutes ?? config.otpExpiryMinutes;
    const rendered = renderRegistrationOtpEmail({
      name: params.name,
      otp: params.otp,
      expiryMinutes,
    });

    const transporter = this.getTransporter();
    await transporter.sendMail({
      from: config.emailFrom,
      to: params.to,
      subject: rendered.subject,
      text: rendered.text,
      html: rendered.html,
    });

    if (!config.smtpHost && !config.isProd) {
      capturedOutbox.unshift({
        to: params.to.toLowerCase().trim(),
        subject: rendered.subject,
        text: rendered.text,
        html: rendered.html,
        sentAt: new Date().toISOString(),
      });
      if (capturedOutbox.length > 50) {
        capturedOutbox.length = 50;
      }
      logger.info({ to: params.to }, 'Registration OTP email queued via non-production transport');
    } else {
      logger.info({ to: params.to }, 'Registration OTP email dispatched via SMTP');
    }
  }
}

export const emailService = new HookRelayEmailService();

export function getCapturedEmailsForTesting(to?: string): CapturedEmail[] {
  if (!to) return [...capturedOutbox];
  const norm = to.toLowerCase().trim();
  return capturedOutbox.filter((item) => item.to === norm);
}

export function clearCapturedEmailsForTesting(): void {
  capturedOutbox.length = 0;
}
