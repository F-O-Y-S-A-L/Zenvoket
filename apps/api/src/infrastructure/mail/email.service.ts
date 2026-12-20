import { Inject, Injectable } from '@nestjs/common';
import nodemailer, { type Transporter } from 'nodemailer';
import { extractEmailAddress, isGmailSmtpHost } from '@zenvoket/config';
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

const DEFAULT_PLACEHOLDER_FROM = 'no-reply@zenvoket.dev';

function sanitizeSmtpResponse(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const normalized = raw
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/token=[^&\s]+/gi, 'token=[REDACTED]')
    .replace(/https?:\/\/\S+\/reset-password\S*/gi, '[REDACTED_URL]')
    .trim();
  if (!normalized) return null;
  return normalized.slice(0, 200);
}

function getEmailDomain(address: string | null): string | null {
  if (!address) return null;
  const atIndex = address.lastIndexOf('@');
  if (atIndex === -1 || atIndex === address.length - 1) return null;
  return address.slice(atIndex + 1).toLowerCase();
}

export function renderRegistrationOtpEmail(params: {
  name: string;
  otp: string;
  expiryMinutes: number;
}): { subject: string; text: string; html: string } {
  const safeName = escapeHtml(params.name.trim() || 'there');
  const safeOtp = escapeHtml(params.otp);
  const mins = params.expiryMinutes;
  const subject = `Your Zenvoket verification code: ${params.otp}`;

  const text = [
    `Hi ${params.name.trim() || 'there'},`,
    '',
    'Complete your Zenvoket registration by entering this 6-digit verification code:',
    '',
    `    ${params.otp}`,
    '',
    `This code expires in ${mins} minutes.`,
    '',
    'Security notice: Never share this verification code with anyone. Zenvoket staff will never ask you for your code.',
    'If you did not request a Zenvoket account, you can safely ignore this email.',
  ].join('\n');

  const html = `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:24px;background-color:#09090B;color:#FAFAFA;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;margin:0 auto;background-color:#101014;border:1px solid #27272A;border-radius:12px;overflow:hidden;">
      <tr>
        <td style="padding:24px 28px;border-bottom:1px solid #27272A;">
          <span style="font-size:16px;font-weight:700;letter-spacing:-0.02em;color:#FAFAFA;">Zenvoket</span>
          <span style="display:inline-block;margin-left:8px;font-size:12px;color:#A1A1AA;">Account Verification</span>
        </td>
      </tr>
      <tr>
        <td style="padding:28px;">
          <p style="margin:0 0 14px;font-size:15px;line-height:1.5;color:#E4E4E7;">Hi ${safeName},</p>
          <p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#A1A1AA;">
            Enter the following 6-digit verification code to verify your email address and activate your Zenvoket workspace:
          </p>
          <div style="margin:0 0 20px;padding:18px 20px;background-color:#09090B;border:1px solid #27272A;border-radius:10px;text-align:center;">
            <span style="font-family:'JetBrains Mono',SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:30px;font-weight:700;letter-spacing:0.32em;color:#FAFAFA;">${safeOtp}</span>
          </div>
          <p style="margin:0 0 16px;font-size:13px;line-height:1.5;color:#D4D4D8;">
            <strong>Expires in ${mins} minutes.</strong> Your account is only created after this code is verified.
          </p>
          <div style="padding:12px 14px;border:1px solid #3F3F46;background-color:#18181B;border-radius:8px;font-size:12px;line-height:1.5;color:#A1A1AA;">
            <strong style="color:#F59E0B;">Security notice:</strong> Do not share this code with anyone. Zenvoket support will never ask for your verification code. If you did not initiate this sign-up, please ignore this email.
          </div>
        </td>
      </tr>
      <tr>
        <td style="padding:16px 28px;border-top:1px solid #27272A;font-size:11px;color:#71717A;">
          Zenvoket Webhook Infrastructure Platform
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

export function renderAlertNotificationEmail(params: {
  recipientName: string;
  workspaceName: string;
  severity: 'info' | 'warning' | 'critical';
  title: string;
  message: string;
  endpointUrl?: string | null;
  deliveryId?: string | null;
  eventType?: string | null;
  httpStatus?: number | null;
  errorDetail?: string | null;
  dashboardUrl?: string;
}): { subject: string; text: string; html: string } {
  const safeName = escapeHtml(params.recipientName.trim() || 'there');
  const safeWorkspace = escapeHtml(params.workspaceName.trim() || 'Workspace');
  const safeTitle = escapeHtml(params.title);
  const safeMessage = escapeHtml(params.message);
  const severityTag = params.severity.toUpperCase();
  const severityColor =
    params.severity === 'critical'
      ? '#EF4444'
      : params.severity === 'warning'
        ? '#F59E0B'
        : '#10B981';

  const subject = `[Zenvoket · ${severityTag}] ${params.title}`;
  const detailLines = [
    `Workspace: ${params.workspaceName}`,
    params.endpointUrl ? `Endpoint: ${params.endpointUrl}` : null,
    params.eventType ? `Event Type: ${params.eventType}` : null,
    params.deliveryId ? `Delivery ID: ${params.deliveryId}` : null,
    params.httpStatus !== undefined && params.httpStatus !== null
      ? `HTTP Status: ${params.httpStatus}`
      : null,
    params.errorDetail ? `Detail: ${params.errorDetail}` : null,
  ].filter(Boolean) as string[];

  const text = [
    `Hi ${params.recipientName.trim() || 'there'},`,
    '',
    `${params.title}`,
    params.message,
    '',
    ...detailLines,
    params.dashboardUrl ? `\nInspect in Zenvoket: ${params.dashboardUrl}` : '',
  ]
    .filter((line) => line !== '')
    .join('\n');

  const safeDetailsHtml = detailLines
    .map(
      (line) =>
        `<p style="margin:0 0 6px;font-family:'JetBrains Mono',SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:12px;line-height:1.5;color:#D4D4D8;">${escapeHtml(line)}</p>`
    )
    .join('');

  const safeCta = params.dashboardUrl
    ? `<table role="presentation" cellspacing="0" cellpadding="0" style="margin:20px 0 0;">
        <tr>
          <td align="center" style="border-radius:8px;background-color:#8B5CF6;">
            <a href="${escapeHtml(params.dashboardUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:10px 20px;font-size:13px;font-weight:600;color:#FFFFFF;text-decoration:none;border-radius:8px;">
              Open Notification Center
            </a>
          </td>
        </tr>
      </table>`
    : '';

  const html = `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:24px;background-color:#09090B;color:#FAFAFA;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:540px;margin:0 auto;background-color:#101014;border:1px solid #27272A;border-radius:12px;overflow:hidden;">
      <tr>
        <td style="padding:20px 26px;border-bottom:1px solid #27272A;background-color:#15151A;">
          <span style="font-size:15px;font-weight:700;color:#FAFAFA;">Zenvoket Alert</span>
          <span style="display:inline-block;margin-left:10px;font-size:11px;font-weight:700;color:${severityColor};letter-spacing:0.06em;">${severityTag}</span>
          <span style="display:inline-block;margin-left:8px;font-size:12px;color:#A1A1AA;">· ${safeWorkspace}</span>
        </td>
      </tr>
      <tr>
        <td style="padding:26px;">
          <h1 style="margin:0 0 10px;font-size:18px;line-height:1.35;font-weight:600;color:#FAFAFA;">${safeTitle}</h1>
          <p style="margin:0 0 12px;font-size:14px;line-height:1.5;color:#E4E4E7;">Hi ${safeName},</p>
          <p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:#A1A1AA;">${safeMessage}</p>
          <div style="padding:14px 16px;background-color:#09090B;border:1px solid #27272A;border-radius:8px;">
            ${safeDetailsHtml}
          </div>
          ${safeCta}
        </td>
      </tr>
      <tr>
        <td style="padding:14px 26px;border-top:1px solid #27272A;font-size:11px;color:#71717A;">
          Zenvoket Webhook Reliability &amp; Alerting
        </td>
      </tr>
    </table>
  </body>
</html>`;

  return { subject, text, html };
}

export function renderAccountDeletionOtpEmail(params: {
  name: string;
  otp: string;
  expiryMinutes: number;
}): { subject: string; text: string; html: string } {
  const safeName = escapeHtml(params.name.trim() || 'there');
  const safeOtp = escapeHtml(params.otp);
  const mins = params.expiryMinutes;
  const subject = `Confirm Zenvoket account deletion: ${params.otp}`;

  const text = [
    `Hi ${params.name.trim() || 'there'},`,
    '',
    'We received a request to permanently delete your Zenvoket account.',
    'Enter this 6-digit verification code to confirm account deletion:',
    '',
    `    ${params.otp}`,
    '',
    `This code expires in ${mins} minutes and can only be used once.`,
    '',
    'Security notice: Account deletion is permanent. If you did not request this deletion, immediately secure your account and ignore this email.',
  ].join('\n');

  const html = `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:24px;background-color:#09090B;color:#FAFAFA;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;margin:0 auto;background-color:#101014;border:1px solid #27272A;border-radius:12px;overflow:hidden;">
      <tr>
        <td style="padding:22px 28px;border-bottom:1px solid #27272A;background-color:#15151A;">
          <span style="font-size:16px;font-weight:700;letter-spacing:-0.02em;color:#FAFAFA;">Zenvoket</span>
          <span style="display:inline-block;margin-left:8px;font-size:12px;color:#FCA5A5;">Account Deletion Verification</span>
        </td>
      </tr>
      <tr>
        <td style="padding:28px;">
          <p style="margin:0 0 14px;font-size:15px;line-height:1.5;color:#E4E4E7;">Hi ${safeName},</p>
          <p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#A1A1AA;">
            Enter the following 6-digit security code to confirm permanent deletion of your Zenvoket account:
          </p>
          <div style="margin:0 0 20px;padding:18px 20px;background-color:#09090B;border:1px solid #7F1D1D;border-radius:10px;text-align:center;">
            <span style="font-family:'JetBrains Mono',SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:30px;font-weight:700;letter-spacing:0.32em;color:#FAFAFA;">${safeOtp}</span>
          </div>
          <p style="margin:0 0 16px;font-size:13px;line-height:1.5;color:#D4D4D8;">
            <strong>Expires in ${mins} minutes.</strong> This code authorizes permanent deletion of your account and solo workspaces.
          </p>
          <div style="padding:12px 14px;border:1px solid #7F1D1D;background-color:#18181B;border-radius:8px;font-size:12px;line-height:1.5;color:#FCA5A5;">
            <strong>Security warning:</strong> Never share this code with anyone. If you did not request account deletion, ignore this email and review your active sessions immediately.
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

  private resolveEffectiveSender(): string {
    const configuredFrom = this.config.emailFrom.trim();
    const isGmail = isGmailSmtpHost(this.config.smtpHost);
    const smtpUserEmail = extractEmailAddress(this.config.smtpUser);

    if (!isGmail || !smtpUserEmail) {
      return configuredFrom;
    }

    const fromEmail = extractEmailAddress(configuredFrom);
    if (!fromEmail || fromEmail === DEFAULT_PLACEHOLDER_FROM) {
      this.config.logger.warn(
        {
          stage: 'smtp_send',
          smtpHost: this.config.smtpHost,
          reason: 'default_sender_aligned_to_gmail_account',
        },
        'EMAIL_FROM used placeholder sender with Gmail SMTP; using authenticated Gmail account address'
      );
      return `Zenvoket <${smtpUserEmail}>`;
    }

    if (fromEmail !== smtpUserEmail) {
      this.config.logger.warn(
        {
          stage: 'smtp_send',
          smtpHost: this.config.smtpHost,
          fromDomain: getEmailDomain(fromEmail),
          smtpUserDomain: getEmailDomain(smtpUserEmail),
          matchesAuthenticatedAccount: false,
        },
        'EMAIL_FROM differs from authenticated Gmail account; ensure it is a verified Gmail Send-As alias'
      );
    }

    return configuredFrom;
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

    const senderFrom = this.resolveEffectiveSender();
    const transporter = this.getTransporter();
    const info = await transporter.sendMail({
      from: senderFrom,
      to: params.to,
      subject: rendered.subject,
      text: rendered.text,
      html: rendered.html,
    });

    const messageId =
      info && typeof info === 'object' && 'messageId' in info && typeof info.messageId === 'string'
        ? info.messageId
        : null;

    if (!this.config.smtpHost && !this.config.isProd) {
      const hasExplicitRecipientLists =
        info &&
        typeof info === 'object' &&
        (Array.isArray((info as { accepted?: unknown }).accepted) ||
          Array.isArray((info as { rejected?: unknown }).rejected));

      if (hasExplicitRecipientLists) {
        const target = params.to.toLowerCase().trim();
        const acceptedRaw = (info as { accepted?: unknown[] }).accepted;
        const rejectedRaw = (info as { rejected?: unknown[] }).rejected;
        const accepted = Array.isArray(acceptedRaw)
          ? acceptedRaw.map((entry) => String(entry).toLowerCase().trim())
          : [];
        const rejected = Array.isArray(rejectedRaw)
          ? rejectedRaw.map((entry) => String(entry).toLowerCase().trim())
          : [];
        const response = sanitizeSmtpResponse((info as { response?: unknown }).response);

        if (rejected.includes(target) || rejected.length > 0 || !accepted.includes(target)) {
          this.config.logger.error(
            {
              stage: 'smtp_send',
              messageId,
              acceptedCount: accepted.length,
              rejectedCount: rejected.length,
              response,
            },
            'Password reset email rejected by mail transport'
          );
          throw new Error(
            `Password reset email recipient was rejected (accepted=${accepted.length}, rejected=${rejected.length})`
          );
        }

        capturedOutbox.unshift({
          to: target,
          subject: rendered.subject,
          text: rendered.text,
          html: rendered.html,
          sentAt: new Date().toISOString(),
        });
        if (capturedOutbox.length > 200) {
          capturedOutbox.length = 200;
        }
        this.config.logger.info(
          {
            stage: 'smtp_send',
            messageId,
            acceptedCount: accepted.length,
            rejectedCount: rejected.length,
            response,
          },
          'Password reset email accepted by non-production transport'
        );
        return;
      }

      capturedOutbox.unshift({
        to: params.to.toLowerCase().trim(),
        subject: rendered.subject,
        text: rendered.text,
        html: rendered.html,
        sentAt: new Date().toISOString(),
      });
      if (capturedOutbox.length > 200) {
        capturedOutbox.length = 200;
      }
      this.config.logger.info(
        {
          stage: 'smtp_send',
          transport: 'json',
          messageId,
          acceptedCount: 1,
          rejectedCount: 0,
        },
        'Password reset email queued via non-production transport'
      );
      return;
    }

    const target = params.to.toLowerCase().trim();
    const acceptedRaw =
      info && typeof info === 'object' ? (info as { accepted?: unknown[] }).accepted : undefined;
    const rejectedRaw =
      info && typeof info === 'object' ? (info as { rejected?: unknown[] }).rejected : undefined;
    const accepted = Array.isArray(acceptedRaw)
      ? acceptedRaw.map((entry) => String(entry).toLowerCase().trim())
      : [];
    const rejected = Array.isArray(rejectedRaw)
      ? rejectedRaw.map((entry) => String(entry).toLowerCase().trim())
      : [];
    const response =
      info && typeof info === 'object'
        ? sanitizeSmtpResponse((info as { response?: unknown }).response)
        : null;

    if (rejected.includes(target) || rejected.length > 0 || !accepted.includes(target)) {
      this.config.logger.error(
        {
          stage: 'smtp_send',
          messageId,
          acceptedCount: accepted.length,
          rejectedCount: rejected.length,
          response,
        },
        'Password reset email rejected by SMTP server'
      );
      throw new Error(
        `SMTP server did not accept password reset recipient (accepted=${accepted.length}, rejected=${rejected.length})`
      );
    }

    this.config.logger.info(
      {
        stage: 'smtp_send',
        messageId,
        acceptedCount: accepted.length,
        rejectedCount: rejected.length,
        response,
      },
      'Password reset email accepted by SMTP server'
    );
  }

  async sendAlertNotificationEmail(params: {
    to: string;
    recipientName: string;
    workspaceName: string;
    severity: 'info' | 'warning' | 'critical';
    title: string;
    message: string;
    endpointUrl?: string | null;
    deliveryId?: string | null;
    eventType?: string | null;
    httpStatus?: number | null;
    errorDetail?: string | null;
    dashboardUrl?: string;
  }): Promise<void> {
    const rendered = renderAlertNotificationEmail(params);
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
      if (capturedOutbox.length > 200) {
        capturedOutbox.length = 200;
      }
      this.config.logger.info(
        { to: params.to, title: params.title },
        'Alert notification email queued via non-production transport'
      );
    } else {
      this.config.logger.info(
        { to: params.to, title: params.title },
        'Alert notification email dispatched via SMTP'
      );
    }
  }

  async sendAccountDeletionOtpEmail(params: {
    to: string;
    name: string;
    otp: string;
    expiryMinutes?: number;
  }): Promise<void> {
    const expiryMinutes = params.expiryMinutes ?? this.config.otpExpiryMinutes;
    const rendered = renderAccountDeletionOtpEmail({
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
      if (capturedOutbox.length > 200) {
        capturedOutbox.length = 200;
      }
      this.config.logger.info(
        { to: params.to },
        'Account deletion OTP email queued via non-production transport'
      );
    } else {
      this.config.logger.info({ to: params.to }, 'Account deletion OTP email dispatched via SMTP');
    }
  }
}
