import { Inject, Injectable } from '@nestjs/common';
import nodemailer, { type Transporter } from 'nodemailer';
import { AppConfigService } from '../../config/app-config.service.js';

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
  const subject = `Your zenvoket verification code: ${params.otp}`;

  const text = [
    `Hi ${params.name.trim() || 'there'},`,
    '',
    'Complete your zenvoket registration by entering this 6-digit verification code:',
    '',
    `    ${params.otp}`,
    '',
    `This code expires in ${mins} minutes.`,
    '',
    'Security notice: Never share this verification code with anyone. zenvoket staff will never ask you for your code.',
    'If you did not request a zenvoket account, you can safely ignore this email.',
  ].join('\n');

  const html = `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:24px;background-color:#09090B;color:#FAFAFA;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;margin:0 auto;background-color:#101014;border:1px solid #27272A;border-radius:12px;overflow:hidden;">
      <tr>
        <td style="padding:24px 28px;border-bottom:1px solid #27272A;">
          <span style="font-size:16px;font-weight:700;letter-spacing:-0.02em;color:#FAFAFA;">zenvoket</span>
          <span style="display:inline-block;margin-left:8px;font-size:12px;color:#A1A1AA;">Account Verification</span>
        </td>
      </tr>
      <tr>
        <td style="padding:28px;">
          <p style="margin:0 0 14px;font-size:15px;line-height:1.5;color:#E4E4E7;">Hi ${safeName},</p>
          <p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#A1A1AA;">
            Enter the following 6-digit verification code to verify your email address and activate your zenvoket workspace:
          </p>
          <div style="margin:0 0 20px;padding:18px 20px;background-color:#09090B;border:1px solid #27272A;border-radius:10px;text-align:center;">
            <span style="font-family:'JetBrains Mono',SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:30px;font-weight:700;letter-spacing:0.32em;color:#FAFAFA;">${safeOtp}</span>
          </div>
          <p style="margin:0 0 16px;font-size:13px;line-height:1.5;color:#D4D4D8;">
            <strong>Expires in ${mins} minutes.</strong> Your account is only created after this code is verified.
          </p>
          <div style="padding:12px 14px;border:1px solid #3F3F46;background-color:#18181B;border-radius:8px;font-size:12px;line-height:1.5;color:#A1A1AA;">
            <strong style="color:#F59E0B;">Security notice:</strong> Do not share this code with anyone. zenvoket support will never ask for your verification code. If you did not initiate this sign-up, please ignore this email.
          </div>
        </td>
      </tr>
      <tr>
        <td style="padding:16px 28px;border-top:1px solid #27272A;font-size:11px;color:#71717A;">
          zenvoket Webhook Infrastructure Platform
        </td>
      </tr>
    </table>
  </body>
</html>`;

  return { subject, text, html };
}

export function renderPasswordResetEmail(params: {
  name: string;
  resetUrl: string;
  expiryMinutes?: number;
}): { subject: string; text: string; html: string } {
  const parsedUrl = new URL(params.resetUrl);
  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    throw new Error('Password reset URL must use http or https protocol');
  }

  const normalizedUrl = parsedUrl.toString();
  const safeName = escapeHtml(params.name.trim() || 'there');
  const safeUrl = escapeHtml(normalizedUrl);
  const mins = params.expiryMinutes ?? 60;
  const subject = 'Reset Your Zenvoket Password';

  const text = [
    `Hi ${params.name.trim() || 'there'},`,
    '',
    'We received a request to reset the password for your Zenvoket account.',
    'Use the link below to choose a new password:',
    '',
    `Reset Password: ${normalizedUrl}`,
    '',
    `This password reset link expires in ${mins} minutes and can only be used once.`,
    '',
    'Security notice: If you did not request a password reset, you can safely ignore this email and your password will remain unchanged. Never share this reset link with anyone.',
    '',
    'Zenvoket Security Team',
  ].join('\n');

  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${subject}</title>
  </head>
  <body style="margin:0;padding:24px;background-color:#09090B;color:#FAFAFA;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:540px;margin:0 auto;background-color:#101014;border:1px solid #27272A;border-radius:12px;overflow:hidden;">
      <tr>
        <td style="padding:22px 28px;border-bottom:1px solid #27272A;background-color:#15151A;">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
            <tr>
              <td>
                <span style="display:inline-block;padding:4px 8px;border-radius:6px;background-color:#8B5CF6;color:#FFFFFF;font-size:12px;font-weight:700;letter-spacing:0.04em;vertical-align:middle;">ZV</span>
                <span style="display:inline-block;margin-left:10px;font-size:16px;font-weight:700;letter-spacing:-0.02em;color:#FAFAFA;vertical-align:middle;">Zenvoket</span>
              </td>
              <td align="right" style="font-size:12px;color:#A1A1AA;">
                Password Recovery
              </td>
            </tr>
          </table>
        </td>
      </tr>
      <tr>
        <td style="padding:28px;">
          <h1 style="margin:0 0 14px;font-size:20px;line-height:1.3;font-weight:600;color:#FAFAFA;">Reset your Zenvoket password</h1>
          <p style="margin:0 0 14px;font-size:14px;line-height:1.6;color:#E4E4E7;">Hi ${safeName},</p>
          <p style="margin:0 0 22px;font-size:14px;line-height:1.6;color:#A1A1AA;">
            We received a request to reset the password associated with your Zenvoket account. Click the button below to set a new password.
          </p>
          <table role="presentation" cellspacing="0" cellpadding="0" style="margin:0 0 22px;">
            <tr>
              <td align="center" style="border-radius:8px;background-color:#8B5CF6;">
                <a href="${safeUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:12px 24px;font-size:14px;font-weight:600;color:#FFFFFF;text-decoration:none;border-radius:8px;">
                  Reset Password
                </a>
              </td>
            </tr>
          </table>
          <p style="margin:0 0 16px;font-size:13px;line-height:1.5;color:#D4D4D8;">
            <strong>This link expires in ${mins} minutes</strong> and can only be used once.
          </p>
          <div style="margin:0 0 20px;padding:12px 14px;background-color:#09090B;border:1px solid #27272A;border-radius:8px;">
            <p style="margin:0 0 6px;font-size:12px;color:#A1A1AA;">If the button does not work, copy and paste this URL into your browser:</p>
            <p style="margin:0;font-family:'JetBrains Mono',SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:11px;line-height:1.5;color:#C4B5FD;word-break:break-all;">${safeUrl}</p>
          </div>
          <div style="padding:12px 14px;border:1px solid #3F3F46;background-color:#18181B;border-radius:8px;font-size:12px;line-height:1.5;color:#A1A1AA;">
            <strong style="color:#F59E0B;">Security notice:</strong> If you did not request a password reset, you can safely ignore this email—your account password has not been changed. Do not share this reset link with anyone.
          </div>
        </td>
      </tr>
      <tr>
        <td style="padding:16px 28px;border-top:1px solid #27272A;font-size:11px;color:#71717A;">
          Zenvoket · Automated Security Notification
        </td>
      </tr>
    </table>
  </body>
</html>`;

  return { subject, text, html };
}

export function getCapturedEmailsForTesting(to?: string): CapturedEmail[] {
  if (!to) return [...capturedOutbox];
  const norm = to.toLowerCase().trim();
  return capturedOutbox.filter((item) => item.to === norm);
}

export function clearCapturedEmailsForTesting(): void {
  capturedOutbox.length = 0;
}

@Injectable()
export class EmailService {
  private transporter: Transporter | null = null;

  constructor(@Inject(AppConfigService) private readonly config: AppConfigService) {}

  private getTransporter(): Transporter {
    if (this.transporter) return this.transporter;
    if (this.config.smtpHost) {
      if ((this.config.smtpUser && !this.config.smtpPass) || (!this.config.smtpUser && this.config.smtpPass)) {
        throw new Error('SMTP_USER and SMTP_PASS must both be configured for SMTP authentication');
      }
      this.transporter = nodemailer.createTransport({
        host: this.config.smtpHost,
        port: this.config.smtpPort,
        secure: this.config.smtpSecure,
        auth: this.config.smtpUser
          ? {
              user: this.config.smtpUser,
              pass: this.config.smtpPass,
            }
          : undefined,
      });
      return this.transporter;
    }

    if (this.config.isProd) {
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
    const expiryMinutes = params.expiryMinutes ?? this.config.otpExpiryMinutes;
    const rendered = renderRegistrationOtpEmail({
      name: params.name,
      otp: params.otp,
      expiryMinutes,
    });

    const transporter = this.getTransporter();
    await transporter.sendMail({
      from: this.config.emailFrom,
      to: params.to,
      subject: rendered.subject,
      text: rendered.text,
      html: rendered.html,
    });

    if (!this.config.smtpHost && !this.config.isProd) {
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
      this.config.logger.info(
        { to: params.to },
        'Registration OTP email queued via non-production transport'
      );
    } else {
      this.config.logger.info({ to: params.to }, 'Registration OTP email dispatched via SMTP');
    }
  }

  async sendPasswordResetEmail(params: {
    to: string;
    name: string;
    resetUrl: string;
    expiryMinutes?: number;
  }): Promise<void> {
    const expiryMinutes = params.expiryMinutes ?? 60;
    const rendered = renderPasswordResetEmail({
      name: params.name,
      resetUrl: params.resetUrl,
      expiryMinutes,
    });

    const transporter = this.getTransporter();
    await transporter.sendMail({
      from: this.config.emailFrom,
      to: params.to,
      subject: rendered.subject,
      text: rendered.text,
      html: rendered.html,
    });

    if (!this.config.smtpHost && !this.config.isProd) {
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
      this.config.logger.info(
        { to: params.to },
        'Password reset email queued via non-production transport'
      );
    } else {
      this.config.logger.info({ to: params.to }, 'Password reset email dispatched via SMTP');
    }
  }
}
