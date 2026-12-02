import { Resend } from "resend";
import { prisma } from "@/lib/prisma";
import { buildEmailBrandingStyles } from "@/lib/branding";

export type StoreEmailConfig = {
  id: string;
  name: string;
  slug: string;
  mainColor: string;
  welcomeEmailEnabled: boolean;
  orderConfirmationEmailEnabled: boolean;
  invoiceEmailEnabled: boolean;
  senderName: string | null;
  senderEmail: string | null;
  replyToEmail: string | null;
  invoicePrefix?: string | null;
  invoiceFooterText?: string | null;
  shippingOrigin?: unknown;
};

export type WelcomeEmailInput = {
  store: StoreEmailConfig;
  to: string;
  firstName?: string | null;
};

type OrderConfirmationEmailInput = {
  store: StoreEmailConfig;
  to: string;
  firstName?: string | null;
  orderNumber: number;
  total: number;
  currency: string;
};

type InvoiceEmailInput = {
  store: StoreEmailConfig;
  to: string;
  firstName?: string | null;
  orderNumber: number;
  subtotal?: number;
  tax?: number;
  shipping?: number;
  total: number;
  currency: string;
  createdAt?: Date | string | null;
  shippingAddress?: unknown;
  billingAddress?: unknown;
  items?: Array<{ title: string; quantity: number; price: number }>;
};

const RESEND_API_KEY = process.env.RESEND_API_KEY;
const SENDER_FROM_EMAIL = "notifications@pradocommerce.com";

const resend = RESEND_API_KEY ? new Resend(RESEND_API_KEY) : null;

function resolveAppBaseUrl() {
  const configuredUrl =
    process.env.NEXT_PUBLIC_APP_URL ||
    process.env.APP_URL ||
    process.env.VERCEL_PROJECT_PRODUCTION_URL ||
    process.env.VERCEL_URL;

  if (configuredUrl) {
    const withProtocol = /^https?:\/\//i.test(configuredUrl)
      ? configuredUrl
      : `https://${configuredUrl}`;

    return withProtocol.replace(/\/+$/, "");
  }

  if (process.env.NODE_ENV === "production") {
    return "https://pradocommerce.com";
  }

  return "http://localhost:3000";
}

function formatMoney(currency: string, amount: number) {
  return `${currency.toUpperCase()} ${Number(amount).toFixed(2)}`;
}

function displayName(firstName?: string | null) {
  return firstName?.trim() || "there";
}

type QuoteEmailInput = {
  to: string;
  customerName?: string | null;
  customerPhone?: string | null;
  store: {
    name: string;
    senderName?: string | null;
    senderEmail?: string | null;
    replyToEmail?: string | null;
    shippingOrigin?: unknown;
    invoiceFooterText?: string | null;
  };
  quoteNumber: number;
  currency: string;
  subtotal: number;
  tax: number;
  shipping: number;
  total: number;
  createdAt?: Date | string | null;
  validUntil?: Date | null;
  notes?: string | null;
  items: Array<{ title: string; quantity: number; price: number }>;
};

function buildQuotePdfAttachment(input: QuoteEmailInput): { filename: string; content: Buffer } {
  const quoteLabel = `Quote-${input.quoteNumber}`;
  const toLatin1 = (text: string) =>
    text
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^\x20-\x7E]/g, " ")
      .replace(/\\/g, "\\\\")
      .replace(/\(/g, "\\(")
      .replace(/\)/g, "\\)");

  let originAddress = "";
  let originPhone = "";
  if (input.store.shippingOrigin && typeof input.store.shippingOrigin === "object") {
    const origin = input.store.shippingOrigin as Record<string, unknown>;
    if (typeof origin.address === "string") originAddress = origin.address;
    if (typeof origin.phone === "string") originPhone = origin.phone;
  }

  const cmds: string[] = [];
  const drawText = (x: number, y: number, size: number, bold: boolean, text: string) => {
    cmds.push(`BT /${bold ? "F2" : "F1"} ${size} Tf 1 0 0 1 ${x} ${y} Tm (${toLatin1(text)}) Tj ET`);
  };
  const drawLine = (x1: number, y1: number, x2: number, y2: number, width = 0.75) => {
    cmds.push(`${width} w ${x1} ${y1} m ${x2} ${y2} l S`);
  };

  const issuedDate = input.createdAt ? new Date(input.createdAt) : new Date();
  const currency = (input.currency || "USD").toUpperCase();

  // Header
  drawText(50, 740, 18, true, input.store.name.toUpperCase().slice(0, 34));
  let leftHeaderY = 722;
  if (originAddress) {
    drawText(50, leftHeaderY, 9, false, originAddress.replace(/\r?\n/g, ", ").slice(0, 62));
    leftHeaderY -= 12;
  }
  if (input.store.senderEmail) {
    drawText(50, leftHeaderY, 9, false, `Email: ${input.store.senderEmail}`);
    leftHeaderY -= 12;
  }
  if (originPhone) {
    drawText(50, leftHeaderY, 9, false, `Tel: ${originPhone}`);
  }

  drawText(450, 740, 18, true, "QUOTE");
  drawText(450, 722, 11, true, `#${input.quoteNumber}`);
  drawText(450, 708, 9, false, `Date: ${issuedDate.toLocaleDateString("en-US")}`);
  if (input.validUntil) {
    drawText(
      450,
      695,
      9,
      false,
      `Valid until: ${input.validUntil.toLocaleDateString("en-US", { timeZone: "UTC" })}`,
    );
  }

  drawLine(50, 682, 562, 682, 1.5);

  // Prepared For
  drawText(50, 662, 9, true, "PREPARED FOR:");
  const customerDisplayName = input.customerName?.trim() || "Customer";
  drawText(50, 648, 10, true, customerDisplayName.slice(0, 64));
  drawText(50, 635, 9, false, input.to);
  if (input.customerPhone?.trim()) {
    drawText(50, 622, 9, false, `Tel: ${input.customerPhone.trim()}`);
  }

  drawLine(50, 606, 562, 606, 0.75);

  // Items Table
  let y = 586;
  drawText(50, y, 9, true, "#");
  drawText(74, y, 9, true, "ITEM DESCRIPTION");
  drawText(360, y, 9, true, "QTY");
  drawText(415, y, 9, true, "UNIT PRICE");
  drawText(495, y, 9, true, "AMOUNT");
  drawLine(50, y - 8, 562, y - 8, 1);

  y -= 24;
  const maxRows = 16;
  const visibleItems = (input.items || []).slice(0, maxRows);
  visibleItems.forEach((item, index) => {
    const unitPrice = Number(item.price);
    const lineTotal = unitPrice * item.quantity;
    drawText(50, y, 9.5, false, String(index + 1));
    drawText(74, y, 9.5, false, item.title.slice(0, 48));
    drawText(365, y, 9.5, false, String(item.quantity));
    drawText(415, y, 9.5, false, `${currency} ${unitPrice.toFixed(2)}`);
    drawText(495, y, 9.5, true, `${currency} ${lineTotal.toFixed(2)}`);
    drawLine(50, y - 7, 562, y - 7, 0.3);
    y -= 20;
  });

  if (input.items.length > maxRows) {
    drawText(74, y, 8.5, false, `+ ${input.items.length - maxRows} additional item(s)`);
    y -= 18;
  }

  // Totals
  let totalsY = Math.max(Math.min(y - 12, 230), 178);
  drawLine(375, totalsY + 14, 562, totalsY + 14, 0.5);
  drawText(390, totalsY, 10, false, "Subtotal:");
  drawText(485, totalsY, 10, false, `${currency} ${Number(input.subtotal).toFixed(2)}`);
  totalsY -= 16;
  drawText(390, totalsY, 10, false, "Shipping:");
  drawText(485, totalsY, 10, false, `${currency} ${Number(input.shipping).toFixed(2)}`);
  totalsY -= 16;
  drawText(390, totalsY, 10, false, "Tax:");
  drawText(485, totalsY, 10, false, `${currency} ${Number(input.tax).toFixed(2)}`);
  totalsY -= 8;
  drawLine(390, totalsY, 562, totalsY, 1.2);
  totalsY -= 16;
  drawText(390, totalsY, 11, true, "TOTAL:");
  drawText(485, totalsY, 11, true, `${currency} ${Number(input.total).toFixed(2)}`);

  // Notes (left column next to totals if present)
  if (input.notes?.trim()) {
    const rawLines = input.notes.trim().split(/\r?\n/);
    const wrappedLines: string[] = [];
    for (const rawLine of rawLines) {
      const trimmed = rawLine.trim();
      if (!trimmed) continue;
      for (let start = 0; start < trimmed.length; start += 54) {
        wrappedLines.push(trimmed.slice(start, start + 54));
        if (wrappedLines.length >= 4) break;
      }
      if (wrappedLines.length >= 4) break;
    }
    if (wrappedLines.length > 0) {
      let noteY = Math.max(Math.min(y - 12, 230), 178);
      drawText(50, noteY, 9, true, "NOTES:");
      noteY -= 14;
      for (const line of wrappedLines) {
        drawText(50, noteY, 8.5, false, line);
        noteY -= 12;
      }
    }
  }

  // Footer
  drawLine(50, 98, 562, 98, 0.75);
  const footerNote = input.store.invoiceFooterText
    ? input.store.invoiceFooterText.replace(/\r?\n/g, " - ").slice(0, 95)
    : `Thank you for considering ${input.store.name}.`;
  drawText(50, 82, 9.5, true, footerNote);
  drawText(
    50,
    68,
    8.5,
    false,
    "This quote is not a sale until it is converted and accepted.",
  );

  cmds.push("0.58 0.64 0.72 rg");
  drawText(50, 52, 7.5, false, "Powered by Prado Commerce");
  cmds.push("0 0 0 rg");

  const stream = cmds.join("\n");
  const objects = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>\nendobj\n",
    "4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n",
    "5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n",
    `6 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}\nendstream\nendobj\n`,
  ];

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(pdf.length);
    pdf += obj;
  }
  const xrefStart = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`;

  return {
    filename: `${quoteLabel}.pdf`,
    content: Buffer.from(pdf, "latin1"),
  };
}

export async function sendQuoteEmail(input: QuoteEmailInput) {
  if (!resend) {
    throw new Error("RESEND_API_KEY is not configured");
  }

  const customerName = escapeHtml(input.customerName?.trim() || "there");
  const itemRows = input.items
    .map(
      (item) => `
        <tr>
          <td style="padding:10px 8px;border-bottom:1px solid #e2e8f0;">${escapeHtml(item.title)}</td>
          <td style="padding:10px 8px;border-bottom:1px solid #e2e8f0;text-align:center;">${item.quantity}</td>
          <td style="padding:10px 8px;border-bottom:1px solid #e2e8f0;text-align:right;">${formatMoney(input.currency, item.price)}</td>
          <td style="padding:10px 8px;border-bottom:1px solid #e2e8f0;text-align:right;">${formatMoney(input.currency, item.price * item.quantity)}</td>
        </tr>`,
    )
    .join("");
  const validity = input.validUntil
    ? `<p style="margin:0 0 16px;color:#64748b;font-size:13px;">Valid until ${input.validUntil.toLocaleDateString("en-US", {
        year: "numeric",
        month: "long",
        day: "numeric",
        timeZone: "UTC",
      })}.</p>`
    : "";
  const notes = input.notes?.trim()
    ? `<div style="margin:20px 0 0;padding:14px;background:#f8fafc;border-radius:10px;white-space:pre-wrap;">${escapeHtml(input.notes.trim())}</div>`
    : "";

  const pdfAttachment = buildQuotePdfAttachment(input);

  const result = await resend.emails.send({
    from: getFromHeader(input.store),
    to: input.to,
    ...(getReplyTo(input.store) ? { replyTo: getReplyTo(input.store) } : {}),
    subject: `Quote #${input.quoteNumber} from ${input.store.name}`,
    attachments: [pdfAttachment],
    html: `
      <div style="margin:0;padding:24px;background:#f8fafc;font-family:Arial,Helvetica,sans-serif;color:#0f172a;">
        <table role="presentation" style="max-width:680px;width:100%;margin:0 auto;background:#fff;border:1px solid #e2e8f0;border-radius:16px;overflow:hidden;">
          <tr><td style="padding:28px;">
            <p style="margin:0 0 8px;font-size:12px;letter-spacing:.12em;text-transform:uppercase;color:#64748b;">${escapeHtml(input.store.name)}</p>
            <h1 style="margin:0 0 8px;font-size:24px;">Quote #${input.quoteNumber}</h1>
            <p style="margin:0 0 4px;color:#334155;">Hello ${customerName},</p>
            <p style="margin:0 0 16px;color:#334155;">Please review the quote below (a PDF copy is also attached). Reply to this email if you have questions or would like to proceed.</p>
            ${validity}
            <table role="presentation" style="width:100%;border-collapse:collapse;font-size:14px;">
              <thead><tr style="background:#f8fafc;color:#64748b;font-size:11px;text-transform:uppercase;">
                <th style="padding:10px 8px;text-align:left;">Item</th>
                <th style="padding:10px 8px;text-align:center;">Qty</th>
                <th style="padding:10px 8px;text-align:right;">Price</th>
                <th style="padding:10px 8px;text-align:right;">Total</th>
              </tr></thead>
              <tbody>${itemRows}</tbody>
            </table>
            <table role="presentation" style="width:100%;margin-top:18px;font-size:14px;">
              <tr><td style="padding:4px 0;text-align:right;">Subtotal</td><td style="width:130px;padding:4px 0;text-align:right;">${formatMoney(input.currency, input.subtotal)}</td></tr>
              <tr><td style="padding:4px 0;text-align:right;">Tax</td><td style="padding:4px 0;text-align:right;">${formatMoney(input.currency, input.tax)}</td></tr>
              <tr><td style="padding:4px 0;text-align:right;">Shipping</td><td style="padding:4px 0;text-align:right;">${formatMoney(input.currency, input.shipping)}</td></tr>
              <tr style="font-size:17px;font-weight:700;"><td style="padding:10px 0 4px;text-align:right;border-top:1px solid #cbd5e1;">Total</td><td style="padding:10px 0 4px;text-align:right;border-top:1px solid #cbd5e1;">${formatMoney(input.currency, input.total)}</td></tr>
            </table>
            ${notes}
          </td></tr>
        </table>
      </div>
    `,
  });

  if (result.error) {
    throw new Error(result.error.message || "Could not send quote email");
  }
  return result;
}

export type PasswordResetEmailInput = {
  to: string;
  resetUrl: string;
  brandName?: string;
  senderName?: string | null;
  replyTo?: string | null;
};

export async function sendPasswordResetEmail(input: PasswordResetEmailInput) {
  if (!resend) {
    throw new Error("RESEND_API_KEY is not configured");
  }

  const brandName = input.brandName?.trim() || "Prado Commerce";
  const fromName = input.senderName?.trim() || brandName;
  const resetUrl = escapeHtml(input.resetUrl);
  const replyTo = input.replyTo?.trim().toLowerCase();
  const payload = {
    from: `${fromName} <${SENDER_FROM_EMAIL}>`,
    to: input.to,
    subject: `Reset your ${brandName} password`,
    html: `
      <div style="margin:0;padding:24px;background:#f8fafc;font-family:Arial,Helvetica,sans-serif;color:#0f172a;">
        <table role="presentation" style="max-width:620px;width:100%;margin:0 auto;background:#ffffff;border-radius:16px;border:1px solid #e2e8f0;overflow:hidden;">
          <tr>
            <td style="padding:24px 24px 8px 24px;">
              <p style="margin:0 0 8px 0;font-size:12px;letter-spacing:0.12em;text-transform:uppercase;color:#64748b;">${escapeHtml(brandName)}</p>
              <h1 style="margin:0;font-size:24px;line-height:1.3;color:#0f172a;">Reset your password</h1>
            </td>
          </tr>
          <tr>
            <td style="padding:8px 24px 24px 24px;font-size:15px;line-height:1.6;color:#334155;">
              <p style="margin:0 0 16px 0;">We received a request to reset your password. Use the button below to choose a new password.</p>
              <p style="margin:24px 0;">
                <a href="${resetUrl}" style="display:inline-block;border-radius:8px;background:#0891b2;color:#ffffff;font-size:14px;font-weight:600;padding:12px 20px;text-decoration:none;">Reset password</a>
              </p>
              <p style="margin:0 0 8px 0;">This link expires in two hours.</p>
              <p style="margin:0;color:#64748b;font-size:12px;">If you did not request a password reset, you can safely ignore this email.</p>
            </td>
          </tr>
        </table>
      </div>
    `,
    ...(replyTo ? { replyTo } : {}),
  };
  const result = await resend.emails.send(payload);

  if (result.error) {
    throw new Error(result.error.message || "Could not send password reset email");
  }

  return result;
}

function getFromHeader(store: { name: string; senderName?: string | null }) {
  const fromName = store.senderName?.trim() || store.name;
  return `${fromName} <${SENDER_FROM_EMAIL}>`;
}

function getReplyTo(store: { senderEmail?: string | null; replyToEmail?: string | null }) {
  const explicitReplyTo = store.replyToEmail?.trim().toLowerCase();
  if (explicitReplyTo) return explicitReplyTo;

  const senderEmail = store.senderEmail?.trim().toLowerCase();
  return senderEmail || undefined;
}

function baseHtmlShell(store: StoreEmailConfig, heading: string, bodyHtml: string, ctaLabel: string) {
  const theme = buildEmailBrandingStyles(store.mainColor);
  const appBaseUrl = resolveAppBaseUrl();
  const storefrontUrl = `${appBaseUrl}/storefront/${store.slug}`;

  return `
    <div style="margin:0;padding:24px;background:#f8fafc;font-family:Arial,Helvetica,sans-serif;color:#0f172a;">
      <table role="presentation" style="max-width:620px;width:100%;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;${theme.sectionBorder}">
        <tr>
          <td style="padding:24px 24px 8px 24px;">
            <p style="margin:0 0 8px 0;font-size:12px;letter-spacing:0.12em;text-transform:uppercase;color:#64748b;">${store.name}</p>
            <h1 style="margin:0;font-size:24px;line-height:1.3;color:#0f172a;">${heading}</h1>
          </td>
        </tr>
        <tr>
          <td style="padding:8px 24px 24px 24px;font-size:15px;line-height:1.6;color:#334155;">
            ${bodyHtml}
            <p style="margin:24px 0 0 0;">
              <a href="${storefrontUrl}" style="${theme.button}">${ctaLabel}</a>
            </p>
          </td>
        </tr>
      </table>
    </div>
  `;
}

async function sendEmail(
  store: StoreEmailConfig,
  to: string,
  subject: string,
  html: string,
  attachments?: Array<{ filename: string; content: Buffer }>,
) {
  if (!resend) {
    console.warn("[EMAIL_NOTIFICATIONS_DISABLED] RESEND_API_KEY is not configured.");
    return { ok: true, simulated: true };
  }

  const payload: any = {
    from: getFromHeader(store),
    to,
    subject,
    html,
  };

  if (attachments && attachments.length > 0) {
    payload.attachments = attachments;
  }

  const replyTo = getReplyTo(store);
  if (replyTo) {
    payload.replyTo = replyTo;
    payload.reply_to = replyTo;
  }

  return await resend.emails.send(payload);
}

export async function getStoreEmailConfig(storeId: string): Promise<StoreEmailConfig | null> {
  try {
    const store = await prisma.store.findUnique({
      where: { id: storeId },
      select: {
        id: true,
        name: true,
        slug: true,
        mainColor: true,
        welcomeEmailEnabled: true,
        orderConfirmationEmailEnabled: true,
        invoiceEmailEnabled: true,
        senderName: true,
        senderEmail: true,
        replyToEmail: true,
        invoicePrefix: true,
        invoiceFooterText: true,
        shippingOrigin: true,
      },
    });

    return store;
  } catch (error: unknown) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "P2022"
    ) {
      const legacyStore = await prisma.store.findUnique({
        where: { id: storeId },
        select: {
          id: true,
          name: true,
          slug: true,
          mainColor: true,
        },
      });

      if (!legacyStore) return null;

      return {
        ...legacyStore,
        welcomeEmailEnabled: false,
        orderConfirmationEmailEnabled: false,
        invoiceEmailEnabled: false,
        senderName: null,
        senderEmail: null,
        replyToEmail: null,
      };
    }

    throw error;
  }
}

function renderStoreWelcomeHtml(store: StoreEmailConfig, firstName?: string | null): string {
  const brandColor = store.mainColor && /^#[0-9a-fA-F]{6}$/.test(store.mainColor) ? store.mainColor : "#0f172a";
  const greeting = firstName?.trim() ? `Hi ${firstName.trim()},` : "Hi there,";
  const appBaseUrl = resolveAppBaseUrl();
  const storefrontUrl = `${appBaseUrl}/storefront/${store.slug}`;
  const accountUrl = `${storefrontUrl}/account`;
  const supportEmail = store.replyToEmail || store.senderEmail || "";

  return `
    <!DOCTYPE html>
    <html>
      <head>
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
        <style>
          @media only screen and (max-width: 600px) {
            .mobile-outer { padding: 8px 4px !important; }
            .mobile-card { padding: 22px 14px !important; border-radius: 12px !important; }
            .mobile-heading { font-size: 21px !important; }
            .mobile-button { width: 100% !important; box-sizing: border-box !important; text-align: center !important; }
          }
        </style>
      </head>
      <body class="mobile-outer" style="margin:0;padding:16px 8px;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;">
        <table role="presentation" class="mobile-card" style="max-width:580px;width:100%;margin:0 auto;background:#ffffff;border-radius:16px;border:1px solid #e2e8f0;box-shadow:0 1px 4px rgba(0,0,0,0.03);overflow:hidden;border-collapse:collapse;">
          <tr>
            <td style="padding:28px 18px;">
              <div style="text-align:center;padding-bottom:4px;">
                <div style="display:inline-block;padding:4px 12px;border-radius:9999px;background-color:${brandColor}15;margin-bottom:10px;">
                  <span style="font-size:11px;font-weight:700;letter-spacing:0.1em;text-transform:uppercase;color:${brandColor};">${store.name}</span>
                </div>
                <h1 class="mobile-heading" style="margin:6px 0 6px 0;font-size:23px;font-weight:800;line-height:1.28;color:#0f172a;">Welcome to ${store.name}!</h1>
                <p style="margin:0;font-size:13px;color:#64748b;line-height:1.45;">Your customer account has been created successfully.</p>
              </div>

              <div style="border-top:1px solid #f1f5f9;margin:20px 0;"></div>

              <div style="margin:0 0 14px 0;">
                <p style="margin:0 0 8px 0;font-size:15px;font-weight:700;color:#0f172a;">${greeting}</p>
                <p style="margin:0 0 12px 0;font-size:14px;line-height:1.6;color:#334155;">
                  Thank you for creating an account with <strong>${store.name}</strong>. You now have full access to your personalized shopping portal, faster checkouts, and seamless order management.
                </p>
              </div>

              <div style="margin:18px 0 20px 0;">
                <p style="margin:0 0 12px 0;font-size:12px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#475569;">Here is what you can do with your account:</p>
                
                <div style="display:flex;align-items:flex-start;gap:12px;padding-bottom:12px;margin-bottom:12px;border-bottom:1px solid #f1f5f9;">
                  <span style="font-size:17px;line-height:1;padding-top:2px;">⚡</span>
                  <div style="flex:1;">
                    <strong style="font-size:13px;font-weight:700;color:#0f172a;display:block;margin-bottom:2px;">Faster One-Click Checkout</strong>
                    <p style="margin:0;font-size:12px;color:#64748b;line-height:1.45;">Save your preferred shipping and billing details for seamless future purchases.</p>
                  </div>
                </div>

                <div style="display:flex;align-items:flex-start;gap:12px;padding-bottom:12px;margin-bottom:12px;border-bottom:1px solid #f1f5f9;">
                  <span style="font-size:17px;line-height:1;padding-top:2px;">📦</span>
                  <div style="flex:1;">
                    <strong style="font-size:13px;font-weight:700;color:#0f172a;display:block;margin-bottom:2px;">Live Order Tracking</strong>
                    <p style="margin:0;font-size:12px;color:#64748b;line-height:1.45;">Monitor orders from processing to delivery with instant status notifications.</p>
                  </div>
                </div>

                <div style="display:flex;align-items:flex-start;gap:12px;padding-bottom:4px;">
                  <span style="font-size:17px;line-height:1;padding-top:2px;">🧾</span>
                  <div style="flex:1;">
                    <strong style="font-size:13px;font-weight:700;color:#0f172a;display:block;margin-bottom:2px;">Invoices & Order History</strong>
                    <p style="margin:0;font-size:12px;color:#64748b;line-height:1.45;">Access detailed receipts, invoices, and reorder past favorites anytime.</p>
                  </div>
                </div>
              </div>

              <div style="text-align:center;margin:24px 0 16px 0;">
                <a href="${storefrontUrl}" class="mobile-button" style="background:${brandColor};color:#ffffff;border-radius:9999px;padding:13px 28px;font-size:14px;font-weight:700;text-decoration:none;display:inline-block;box-shadow:0 2px 6px rgba(0,0,0,0.08);">
                  Start Shopping at ${store.name} &rarr;
                </a>
                <div style="margin-top:12px;">
                  <a href="${accountUrl}" style="font-size:12px;color:#64748b;text-decoration:underline;">
                    Go to my account profile
                  </a>
                </div>
              </div>

              <div style="border-top:1px solid #f1f5f9;margin:20px 0;"></div>

              <div style="margin:0 0 14px 0;text-align:center;">
                <p style="margin:0;font-size:12px;line-height:1.5;color:#64748b;">
                  Need help or have questions about an order? Simply reply directly to this email${supportEmail ? ` or contact us at <a href="mailto:${supportEmail}" style="color:${brandColor};text-decoration:underline;">${supportEmail}</a>` : ""}.
                </p>
              </div>

              <div style="text-align:center;margin-top:14px;">
                <p style="margin:0 0 4px 0;font-size:12px;font-weight:600;color:#64748b;">${store.name} • Powered by Prado Commerce</p>
                <p style="margin:0;font-size:11px;color:#94a3b8;line-height:1.4;">You received this email because an account was registered with your email on ${store.name}.</p>
              </div>
            </td>
          </tr>
        </table>
      </body>
    </html>
  `;
}

export async function sendWelcomeEmail(input: WelcomeEmailInput) {
  const html = renderStoreWelcomeHtml(input.store, input.firstName);
  return await sendEmail(input.store, input.to, `Welcome to ${input.store.name}!`, html);
}

export async function sendOrderConfirmationEmail(input: OrderConfirmationEmailInput) {
  const html = baseHtmlShell(
    input.store,
    `Order #${input.orderNumber} confirmed`,
    `<p style="margin:0 0 12px 0;">Hi ${displayName(input.firstName)},</p>
     <p style="margin:0 0 12px 0;">We received your order and it is now being prepared.</p>
     <p style="margin:0 0 12px 0;"><strong>Total:</strong> ${formatMoney(input.currency, input.total)}</p>
     <p style="margin:0;">You will receive updates as your order moves through fulfillment.</p>`,
    "Continue shopping",
  );

  await sendEmail(input.store, input.to, `Order #${input.orderNumber} confirmed`, html);
}

function buildInvoicePdfAttachment(input: InvoiceEmailInput): { filename: string; content: Buffer } {
  const invoiceNum = `${(input.store.invoicePrefix || "INV-").trim()}${input.orderNumber}`;
  const toLatin1 = (text: string) =>
    text
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^\x20-\x7E]/g, " ")
      .replace(/\\/g, "\\\\")
      .replace(/\(/g, "\\(")
      .replace(/\)/g, "\\)");

  const parseAddr = (value: unknown) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, string | undefined>)
      : null;

  let originAddress = "";
  let originPhone = "";
  if (input.store.shippingOrigin && typeof input.store.shippingOrigin === "object") {
    const o = input.store.shippingOrigin as Record<string, unknown>;
    if (typeof o.address === "string") originAddress = o.address;
    if (typeof o.phone === "string") originPhone = o.phone;
  }

  const parsedBilling = parseAddr(input.billingAddress);
  const parsedShipping = parseAddr(input.shippingAddress);

  const cmds: string[] = [];
  const drawText = (x: number, y: number, size: number, bold: boolean, text: string) => {
    cmds.push(`BT /${bold ? "F2" : "F1"} ${size} Tf 1 0 0 1 ${x} ${y} Tm (${toLatin1(text)}) Tj ET`);
  };
  const drawLine = (x1: number, y1: number, x2: number, y2: number, width = 0.75) => {
    cmds.push(`${width} w ${x1} ${y1} m ${x2} ${y2} l S`);
  };

  const issuedDate = input.createdAt ? new Date(input.createdAt) : new Date();

  drawText(50, 740, 18, true, input.store.name.toUpperCase());
  if (input.store.senderEmail) drawText(50, 722, 9, false, `Email: ${input.store.senderEmail}`);
  if (originPhone) drawText(50, 710, 9, false, `Tel: ${originPhone}`);

  drawText(450, 740, 18, true, "INVOICE");
  drawText(450, 722, 11, true, `#${invoiceNum}`);
  drawText(450, 708, 9, false, `Date: ${issuedDate.toLocaleDateString("en-US")}`);

  drawLine(50, 692, 562, 692, 1.5);

  drawText(50, 672, 9, true, "BILLED TO:");
  const billName =
    [parsedBilling?.firstName, parsedBilling?.lastName].filter(Boolean).join(" ") ||
    [parsedShipping?.firstName, parsedShipping?.lastName].filter(Boolean).join(" ") ||
    input.firstName?.trim() ||
    input.to;
  drawText(50, 658, 10, true, billName);
  drawText(50, 645, 9, false, input.to);
  if (parsedBilling?.line1) drawText(50, 632, 9, false, parsedBilling.line1);
  if (parsedBilling?.city || parsedBilling?.state) {
    drawText(
      50,
      619,
      9,
      false,
      [parsedBilling?.city, parsedBilling?.state, parsedBilling?.postalCode, parsedBilling?.country]
        .filter(Boolean)
        .join(", "),
    );
  }

  drawText(310, 672, 9, true, "SHIPPED TO:");
  if (parsedShipping && (parsedShipping.line1 || parsedShipping.city)) {
    const shipName =
      [parsedShipping.firstName, parsedShipping.lastName].filter(Boolean).join(" ") || billName;
    drawText(310, 658, 10, true, shipName);
    if (parsedShipping.line1) drawText(310, 645, 9, false, parsedShipping.line1);
    drawText(
      310,
      632,
      9,
      false,
      [parsedShipping.city, parsedShipping.state, parsedShipping.postalCode, parsedShipping.country]
        .filter(Boolean)
        .join(", "),
    );
    if (parsedShipping.phone) drawText(310, 619, 9, false, `Tel: ${parsedShipping.phone}`);
  } else {
    drawText(310, 658, 9, false, "Same as billing address");
  }

  drawLine(50, 600, 562, 600, 0.75);

  let y = 580;
  drawText(50, y, 9, true, "ITEM DESCRIPTION");
  drawText(360, y, 9, true, "QTY");
  drawText(420, y, 9, true, "UNIT PRICE");
  drawText(500, y, 9, true, "AMOUNT");
  drawLine(50, y - 8, 562, y - 8, 1);

  y -= 24;
  for (const item of (input.items || []).slice(0, 18)) {
    const unitPrice = Number(item.price);
    const lineTotal = unitPrice * item.quantity;
    drawText(50, y, 9.5, false, item.title.slice(0, 52));
    drawText(365, y, 9.5, false, String(item.quantity));
    drawText(420, y, 9.5, false, `${input.currency} ${unitPrice.toFixed(2)}`);
    drawText(500, y, 9.5, true, `${input.currency} ${lineTotal.toFixed(2)}`);
    drawLine(50, y - 7, 562, y - 7, 0.3);
    y -= 20;
  }

  let totalsY = Math.min(y - 14, 182);
  const subVal = typeof input.subtotal === "number" ? input.subtotal : input.total;
  const shipVal = typeof input.shipping === "number" ? input.shipping : 0;
  const taxVal = typeof input.tax === "number" ? input.tax : 0;

  drawLine(375, totalsY + 14, 562, totalsY + 14, 0.5);
  drawText(390, totalsY, 10, false, "Subtotal:");
  drawText(485, totalsY, 10, false, `${input.currency} ${subVal.toFixed(2)}`);
  totalsY -= 16;
  drawText(390, totalsY, 10, false, "Shipping:");
  drawText(485, totalsY, 10, false, `${input.currency} ${shipVal.toFixed(2)}`);
  totalsY -= 16;
  drawText(390, totalsY, 10, false, "Tax:");
  drawText(485, totalsY, 10, false, `${input.currency} ${taxVal.toFixed(2)}`);
  totalsY -= 8;
  drawLine(390, totalsY, 562, totalsY, 1.2);
  totalsY -= 16;
  drawText(390, totalsY, 11, true, "TOTAL:");
  drawText(485, totalsY, 11, true, `${input.currency} ${Number(input.total).toFixed(2)}`);

  drawLine(50, 96, 562, 96, 0.75);
  const footerNote = input.store.invoiceFooterText
    ? input.store.invoiceFooterText.replace(/\r?\n/g, " · ").slice(0, 95)
    : "Thank you for your business!";
  drawText(50, 80, 9.5, true, footerNote);

  const businessDetails = [
    input.store.name,
    originAddress ? originAddress.replace(/\r?\n/g, ", ") : "",
    input.store.senderEmail ? `Email: ${input.store.senderEmail}` : "",
    originPhone ? `Tel: ${originPhone}` : "",
  ]
    .filter(Boolean)
    .join("  |  ")
    .slice(0, 110);
  drawText(50, 65, 8.5, false, businessDetails);

  cmds.push("0.58 0.64 0.72 rg");
  drawText(50, 50, 7.5, false, "Powered by Prado Commerce");
  cmds.push("0 0 0 rg");

  const stream = cmds.join("\n");
  const objects = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>\nendobj\n",
    "4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n",
    "5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n",
    `6 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}\nendstream\nendobj\n`,
  ];

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(pdf.length);
    pdf += obj;
  }
  const xrefStart = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`;

  return {
    filename: `${invoiceNum}.pdf`,
    content: Buffer.from(pdf, "latin1"),
  };
}

export async function sendInvoiceEmail(input: InvoiceEmailInput) {
  const itemsTableHtml =
    input.items && input.items.length > 0
      ? `
      <table role="presentation" style="width:100%;border-collapse:collapse;font-size:13px;margin:16px 0;">
        <thead>
          <tr style="background:#f8fafc;color:#64748b;font-size:11px;text-transform:uppercase;">
            <th style="padding:8px;text-align:left;border-bottom:1px solid #e2e8f0;">Item</th>
            <th style="padding:8px;text-align:center;border-bottom:1px solid #e2e8f0;">Qty</th>
            <th style="padding:8px;text-align:right;border-bottom:1px solid #e2e8f0;">Price</th>
            <th style="padding:8px;text-align:right;border-bottom:1px solid #e2e8f0;">Total</th>
          </tr>
        </thead>
        <tbody>
          ${input.items
            .map(
              (item) => `
            <tr>
              <td style="padding:8px;border-bottom:1px solid #f1f5f9;">${escapeHtml(item.title)}</td>
              <td style="padding:8px;border-bottom:1px solid #f1f5f9;text-align:center;">${item.quantity}</td>
              <td style="padding:8px;border-bottom:1px solid #f1f5f9;text-align:right;">${formatMoney(input.currency, item.price)}</td>
              <td style="padding:8px;border-bottom:1px solid #f1f5f9;text-align:right;font-weight:600;">${formatMoney(input.currency, item.price * item.quantity)}</td>
            </tr>`,
            )
            .join("")}
        </tbody>
      </table>`
      : "";

  const breakdownHtml =
    typeof input.subtotal === "number"
      ? `<p style="margin:0 0 4px 0;"><strong>Subtotal:</strong> ${formatMoney(input.currency, input.subtotal)}</p>
         ${typeof input.shipping === "number" && input.shipping > 0 ? `<p style="margin:0 0 4px 0;"><strong>Shipping:</strong> ${formatMoney(input.currency, input.shipping)}</p>` : ""}
         ${typeof input.tax === "number" && input.tax > 0 ? `<p style="margin:0 0 8px 0;"><strong>Tax:</strong> ${formatMoney(input.currency, input.tax)}</p>` : ""}`
      : "";

  const html = baseHtmlShell(
    input.store,
    `Invoice for order #${input.orderNumber}`,
    `<p style="margin:0 0 12px 0;">Hi ${displayName(input.firstName)},</p>
     <p style="margin:0 0 12px 0;">Here is the invoice for your order #${input.orderNumber} from <strong>${escapeHtml(input.store.name)}</strong>.</p>
     ${itemsTableHtml}
     ${breakdownHtml}
     <p style="margin:0 0 12px 0;font-size:16px;"><strong>Total Amount:</strong> ${formatMoney(input.currency, input.total)}</p>
     <p style="margin:0;">Thank you for shopping with ${escapeHtml(input.store.name)}.</p>`,
    "View storefront",
  );

  const pdfAttachment = buildInvoicePdfAttachment(input);

  return await sendEmail(
    input.store,
    input.to,
    `Invoice for order #${input.orderNumber}`,
    html,
    [pdfAttachment],
  );
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

type StoreContactMessageInput = {
  storeName: string;
  to: string;
  buyerName: string;
  buyerEmail: string;
  buyerPhone?: string | null;
  message: string;
};

// Sends a storefront contact-form message to the tenant; replies go straight to the buyer.
export async function sendStoreContactMessageEmail(input: StoreContactMessageInput) {
  if (!resend) {
    console.warn("[STORE_CONTACT_EMAIL_DISABLED] RESEND_API_KEY is not configured.");
    return { ok: true, simulated: true };
  }

  const buyerName = escapeHtml(input.buyerName);
  const buyerEmail = escapeHtml(input.buyerEmail);
  const phoneRow = input.buyerPhone
    ? `<p style="margin:0 0 6px 0;"><strong>Phone:</strong> ${escapeHtml(input.buyerPhone)}</p>`
    : "";

  const html = `
    <div style="margin:0;padding:24px;background:#f8fafc;font-family:Arial,Helvetica,sans-serif;color:#0f172a;">
      <table role="presentation" style="max-width:620px;width:100%;margin:0 auto;background:#ffffff;border-radius:16px;border:1px solid #e2e8f0;overflow:hidden;">
        <tr>
          <td style="padding:24px;">
            <p style="margin:0 0 8px 0;font-size:12px;letter-spacing:0.12em;text-transform:uppercase;color:#64748b;">${escapeHtml(input.storeName)}</p>
            <h1 style="margin:0 0 16px 0;font-size:22px;line-height:1.3;color:#0f172a;">New message from your storefront</h1>
            <p style="margin:0 0 6px 0;"><strong>Name:</strong> ${buyerName}</p>
            <p style="margin:0 0 6px 0;"><strong>Email:</strong> ${buyerEmail}</p>
            ${phoneRow}
            <div style="margin-top:16px;padding:16px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;white-space:pre-wrap;font-size:14px;line-height:1.6;color:#334155;">${escapeHtml(input.message)}</div>
            <p style="margin:16px 0 0 0;font-size:12px;color:#94a3b8;">Reply to this email to respond directly to ${buyerName}.</p>
          </td>
        </tr>
      </table>
    </div>
  `;

  return await resend.emails.send({
    from: getFromHeader({ name: input.storeName }),
    to: input.to,
    replyTo: input.buyerEmail,
    subject: `New contact message from ${input.buyerName}`,
    html,
  });
}

type SupportTicketInput = {
  userEmail: string;
  userName?: string | null;
  userId?: string | null;
  subject: string;
  category?: string;
  priority?: string;
  message: string;
};

export async function sendSupportTicketEmail(input: SupportTicketInput) {
  const from = "Prado Support <notifications@pradojob.com>";
  const to = "support@pradocommerce.com";
  const replyTo = input.userEmail.trim();

  if (!resend) {
    console.warn("[SUPPORT_TICKET_DISABLED] RESEND_API_KEY is not configured.");
    return { ok: true, simulated: true };
  }

  const categoryLabel = input.category || "General Support";
  const priorityLabel = input.priority || "NORMAL";
  const userDisplayName = input.userName?.trim() || input.userEmail;

  const html = `
    <div style="margin:0;padding:24px;background:#f8fafc;font-family:Arial,Helvetica,sans-serif;color:#0f172a;">
      <table role="presentation" style="max-width:640px;width:100%;margin:0 auto;background:#ffffff;border-radius:16px;border:1px solid #e2e8f0;overflow:hidden;box-shadow:0 4px 12px rgba(15,23,42,0.05);">
        <tr>
          <td style="padding:24px 28px;background:#0f172a;color:#ffffff;">
            <p style="margin:0 0 6px 0;font-size:11px;letter-spacing:0.18em;text-transform:uppercase;color:#94a3b8;font-weight:700;">Prado Commerce Support Ticket</p>
            <h1 style="margin:0;font-size:22px;font-weight:700;line-height:1.3;color:#ffffff;">${input.subject}</h1>
          </td>
        </tr>
        <tr>
          <td style="padding:24px 28px;font-size:14px;line-height:1.6;color:#334155;">
            <table role="presentation" style="width:100%;margin-bottom:24px;border-collapse:collapse;font-size:13px;">
              <tr>
                <td style="padding:8px 0;border-bottom:1px solid #f1f5f9;color:#64748b;width:130px;"><strong>Submitted By:</strong></td>
                <td style="padding:8px 0;border-bottom:1px solid #f1f5f9;color:#0f172a;font-weight:600;">${userDisplayName} &lt;${input.userEmail}&gt;</td>
              </tr>
              ${input.userId ? `
              <tr>
                <td style="padding:8px 0;border-bottom:1px solid #f1f5f9;color:#64748b;"><strong>User ID:</strong></td>
                <td style="padding:8px 0;border-bottom:1px solid #f1f5f9;color:#0f172a;font-family:monospace;">${input.userId}</td>
              </tr>` : ""}
              <tr>
                <td style="padding:8px 0;border-bottom:1px solid #f1f5f9;color:#64748b;"><strong>Category:</strong></td>
                <td style="padding:8px 0;border-bottom:1px solid #f1f5f9;color:#0f172a;">${categoryLabel}</td>
              </tr>
              <tr>
                <td style="padding:8px 0;border-bottom:1px solid #f1f5f9;color:#64748b;"><strong>Priority:</strong></td>
                <td style="padding:8px 0;border-bottom:1px solid #f1f5f9;color:#0f172a;"><span style="display:inline-block;padding:2px 8px;border-radius:12px;font-size:11px;font-weight:700;background:#e2e8f0;color:#1e293b;">${priorityLabel}</span></td>
              </tr>
              <tr>
                <td style="padding:8px 0;color:#64748b;"><strong>Submitted At:</strong></td>
                <td style="padding:8px 0;color:#0f172a;">${new Date().toUTCString()}</td>
              </tr>
            </table>

            <div style="background:#f8fafc;padding:20px;border-radius:12px;border:1px solid #e2e8f0;">
              <p style="margin:0 0 10px 0;font-weight:700;color:#0f172a;font-size:12px;text-transform:uppercase;letter-spacing:0.12em;">Ticket Message:</p>
              <div style="white-space:pre-wrap;color:#334155;font-size:14px;line-height:1.6;">${input.message}</div>
            </div>

            <p style="margin:24px 0 0 0;font-size:12px;color:#94a3b8;border-t:1px solid #f1f5f9;padding-top:16px;">
              Replying to this email directly will respond to <strong>${input.userEmail}</strong>.
            </p>
          </td>
        </tr>
      </table>
    </div>
  `;

  return await resend.emails.send({
    from,
    to,
    replyTo,
    subject: `[Helpdesk Ticket] ${input.subject}`,
    html,
  });
}

function renderMerchantWelcomeHtml(plan: "STARTER" | "PRO" | "ENTERPRISE", name?: string | null, dashboardUrl?: string): string {
  const planDisplayNames = {
    STARTER: "Starter",
    PRO: "Pro",
    ENTERPRISE: "Enterprise",
  };
  const planName = planDisplayNames[plan] || "Starter";
  const greeting = name?.trim() ? `Hi ${name.trim()},` : "Hi there,";
  const targetDashboardUrl = dashboardUrl || "https://pradocommerce.com/dashboard";

  return `
    <!DOCTYPE html>
    <html>
      <head>
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
        <style>
          @media only screen and (max-width: 600px) {
            .mobile-outer { padding: 8px 4px !important; }
            .mobile-card { padding: 22px 14px !important; border-radius: 12px !important; }
            .mobile-heading { font-size: 21px !important; }
            .mobile-button { width: 100% !important; box-sizing: border-box !important; text-align: center !important; }
          }
        </style>
      </head>
      <body class="mobile-outer" style="margin:0;padding:16px 8px;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;">
        <table role="presentation" class="mobile-card" style="max-width:580px;width:100%;margin:0 auto;background:#ffffff;border-radius:16px;border:1px solid #e2e8f0;box-shadow:0 1px 4px rgba(0,0,0,0.03);overflow:hidden;border-collapse:collapse;">
          <tr>
            <td style="padding:28px 18px;">
              <!-- Header Badge -->
              <div style="text-align:center;padding-bottom:4px;">
                <div style="display:inline-block;padding:4px 12px;border-radius:9999px;background-color:#eff6ff;border:1px solid #dbeafe;margin-bottom:10px;">
                  <span style="font-size:11px;font-weight:700;letter-spacing:0.1em;text-transform:uppercase;color:#2563eb;">${planName} Plan • Prado Commerce</span>
                </div>
                <h1 class="mobile-heading" style="margin:6px 0 6px 0;font-size:23px;font-weight:800;line-height:1.28;color:#0f172a;">Welcome to Prado Commerce</h1>
                <p style="margin:0;font-size:13px;color:#64748b;line-height:1.45;">The unified commerce platform built to streamline your physical and digital store.</p>
              </div>

              <div style="border-top:1px solid #f1f5f9;margin:20px 0;"></div>

              <!-- Intro -->
              <div style="margin:0 0 14px 0;">
                <p style="margin:0 0 8px 0;font-size:15px;font-weight:700;color:#0f172a;">${greeting}</p>
                <p style="margin:0 0 12px 0;font-size:14px;line-height:1.6;color:#334155;">
                  Welcome aboard! Your Prado Commerce merchant account is fully activated on the <strong>${planName}</strong> plan. You are now equipped with enterprise-grade multi-location POS, automated inventory sync, customer management, and high-converting storefronts.
                </p>
              </div>

              <!-- 4 Quick Steps (Plain numbers, no dark circles, open mobile-friendly rows) -->
              <div style="margin:18px 0 20px 0;">
                <p style="margin:0 0 12px 0;font-size:12px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#475569;">4 Quick Steps to Get Started</p>

                <div style="display:flex;align-items:flex-start;gap:12px;padding-bottom:12px;margin-bottom:12px;border-bottom:1px solid #f1f5f9;">
                  <span style="font-size:15px;font-weight:800;color:#0f172a;flex-shrink:0;min-width:14px;line-height:20px;">1</span>
                  <div style="flex:1;">
                    <strong style="font-size:13px;font-weight:700;color:#0f172a;display:block;margin-bottom:2px;">Brand Your Storefront</strong>
                    <p style="margin:0;font-size:12px;color:#64748b;line-height:1.45;">Customize your logo, brand colors, and contact info in <em>Settings &rarr; Store Details</em>.</p>
                  </div>
                </div>

                <div style="display:flex;align-items:flex-start;gap:12px;padding-bottom:12px;margin-bottom:12px;border-bottom:1px solid #f1f5f9;">
                  <span style="font-size:15px;font-weight:800;color:#0f172a;flex-shrink:0;min-width:14px;line-height:20px;">2</span>
                  <div style="flex:1;">
                    <strong style="font-size:13px;font-weight:700;color:#0f172a;display:block;margin-bottom:2px;">Set Up Inventory & Products</strong>
                    <p style="margin:0;font-size:12px;color:#64748b;line-height:1.45;">Create products, import via CSV or WooCommerce, and manage multi-location stock levels.</p>
                  </div>
                </div>

                <div style="display:flex;align-items:flex-start;gap:12px;padding-bottom:12px;margin-bottom:12px;border-bottom:1px solid #f1f5f9;">
                  <span style="font-size:15px;font-weight:800;color:#0f172a;flex-shrink:0;min-width:14px;line-height:20px;">3</span>
                  <div style="flex:1;">
                    <strong style="font-size:13px;font-weight:700;color:#0f172a;display:block;margin-bottom:2px;">Configure Payment Gateways</strong>
                    <p style="margin:0;font-size:12px;color:#64748b;line-height:1.45;">Accept card payments seamlessly with Stripe, PixelPay, or Authorize.Net in <em>Settings &rarr; Payments</em>.</p>
                  </div>
                </div>

                <div style="display:flex;align-items:flex-start;gap:12px;padding-bottom:4px;">
                  <span style="font-size:15px;font-weight:800;color:#0f172a;flex-shrink:0;min-width:14px;line-height:20px;">4</span>
                  <div style="flex:1;">
                    <strong style="font-size:13px;font-weight:700;color:#0f172a;display:block;margin-bottom:2px;">Launch Your POS Terminal</strong>
                    <p style="margin:0;font-size:12px;color:#64748b;line-height:1.45;">Ring up orders, scan barcodes, and handle cash/card payments directly from the integrated POS.</p>
                  </div>
                </div>
              </div>

              <!-- CTA -->
              <div style="text-align:center;margin:24px 0 16px 0;">
                <a href="${targetDashboardUrl}" class="mobile-button" style="background:#0f172a;color:#ffffff;border-radius:9999px;padding:13px 28px;font-size:14px;font-weight:700;text-decoration:none;display:inline-block;box-shadow:0 2px 6px rgba(0,0,0,0.08);">
                  Open Merchant Dashboard &rarr;
                </a>
              </div>

              <div style="border-top:1px solid #f1f5f9;margin:20px 0;"></div>

              <!-- Support -->
              <div style="margin:0 0 14px 0;text-align:center;">
                <p style="margin:0;font-size:12px;line-height:1.5;color:#64748b;">
                  Need assistance setting up your store? Reply to this email or reach our support team anytime at <a href="mailto:support@pradocommerce.com" style="color:#2563eb;text-decoration:underline;">support@pradocommerce.com</a>.
                </p>
              </div>

              <!-- Footer with Prado Systems -->
              <div style="text-align:center;margin-top:14px;">
                <p style="margin:0 0 4px 0;font-size:12px;font-weight:600;color:#64748b;">Prado Systems • All Rights Reserved</p>
                <p style="margin:0;font-size:11px;color:#94a3b8;line-height:1.4;">You received this email because you signed up or updated your account at pradocommerce.com.</p>
              </div>
            </td>
          </tr>
        </table>
      </body>
    </html>
  `;
}

export type MerchantSubscriptionEmailInput = {
  email: string;
  name?: string | null;
  plan: "STARTER" | "PRO" | "ENTERPRISE";
};

export async function sendMerchantSubscriptionWelcomeEmail(input: MerchantSubscriptionEmailInput) {
  const from = "Prado Commerce <notifications@pradocommerce.com>";
  const to = input.email;

  if (!resend) {
    console.warn("[MERCHANT_WELCOME_EMAIL_DISABLED] RESEND_API_KEY is not configured.");
    return { ok: true, simulated: true };
  }

  const appBaseUrl = resolveAppBaseUrl();
  const dashboardUrl = `${appBaseUrl}/dashboard`;
  const planDisplayNames = {
    STARTER: "Starter",
    PRO: "Pro",
    ENTERPRISE: "Enterprise",
  };
  const planName = planDisplayNames[input.plan] || "Starter";

  const html = renderMerchantWelcomeHtml(input.plan, input.name, dashboardUrl);

  return await resend.emails.send({
    from,
    to,
    subject: `Welcome to Prado Commerce - ${planName} Plan Activated`,
    html,
  });
}

export type PurchaseOrderItemEmail = {
  title: string;
  sku?: string | null;
  qtyOrdered: number;
  unitCost: number;
  totalCost: number;
};

export type PurchaseOrderVendorEmailInput = {
  store: {
    id: string;
    name: string;
    slug?: string | null;
    mainColor?: string | null;
    currency?: string;
    senderName?: string | null;
    senderEmail?: string | null;
    replyToEmail?: string | null;
    logoUrl?: string | null;
    shippingOrigin?: {
      address?: string;
      city?: string;
      state?: string;
      postalCode?: string;
      country?: string;
    } | null;
  };
  to: string;
  vendorName: string;
  vendorContactName?: string | null;
  vendorAddress?: string | null;
  vendorPhone?: string | null;
  poNumber: string;
  issueDate?: string | Date | null;
  expectedDate?: string | Date | null;
  notes?: string | null;
  currency: string;
  subtotal: number;
  tax: number;
  shipping: number;
  total: number;
  items: PurchaseOrderItemEmail[];
};

export async function sendPurchaseOrderVendorEmail(input: PurchaseOrderVendorEmailInput) {
  if (!resend) {
    console.warn("[PO_VENDOR_EMAIL_DISABLED] RESEND_API_KEY is not configured.");
    return { ok: true, simulated: true };
  }

  const from = getFromHeader(input.store);
  const replyTo = getReplyTo(input.store);
  const greetingName = input.vendorContactName?.trim() || input.vendorName;

  const issueDateFormatted = input.issueDate
    ? new Date(input.issueDate).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" })
    : new Date().toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });

  const expectedDateFormatted = input.expectedDate
    ? new Date(input.expectedDate).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" })
    : null;

  const destinationParts = [
    input.store.shippingOrigin?.address,
    input.store.shippingOrigin?.city,
    input.store.shippingOrigin?.state,
    input.store.shippingOrigin?.postalCode,
    input.store.shippingOrigin?.country,
  ].filter(Boolean);

  const destinationAddress = destinationParts.length > 0 ? destinationParts.join(", ") : null;

  const itemsRows = input.items
    .map(
      (item) => `
        <tr style="border-bottom:1px solid #e2e8f0;">
          <td style="padding:12px 10px;font-size:14px;color:#0f172a;vertical-align:top;">
            <strong>${item.title}</strong>
            ${item.sku ? `<div style="font-size:11px;color:#64748b;margin-top:2px;">SKU: ${item.sku}</div>` : ""}
          </td>
          <td style="padding:12px 10px;font-size:14px;text-align:center;color:#334155;vertical-align:top;">${item.qtyOrdered}</td>
          <td style="padding:12px 10px;font-size:14px;text-align:right;color:#334155;vertical-align:top;">${formatMoney(input.currency, item.unitCost)}</td>
          <td style="padding:12px 10px;font-size:14px;text-align:right;font-weight:600;color:#0f172a;vertical-align:top;">${formatMoney(input.currency, item.totalCost)}</td>
        </tr>
      `
    )
    .join("");

  const html = `
    <div style="margin:0;padding:24px;background:#f8fafc;font-family:Arial,Helvetica,sans-serif;color:#0f172a;">
      <table role="presentation" style="max-width:680px;width:100%;margin:0 auto;background:#ffffff;border-radius:16px;border:1px solid #e2e8f0;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,0.05);">
        <!-- Header -->
        <tr>
          <td style="padding:28px 28px 20px 28px;border-bottom:1px solid #f1f5f9;">
            <table role="presentation" style="width:100%;">
              <tr>
                <td style="vertical-align:top;">
                  ${
                    input.store.logoUrl
                      ? `<img src="${input.store.logoUrl}" alt="${input.store.name}" style="height:38px;max-width:180px;object-fit:contain;margin-bottom:8px;" />`
                      : `<h2 style="margin:0 0 4px 0;font-size:20px;font-weight:bold;color:#0f172a;">${input.store.name}</h2>`
                  }
                  <p style="margin:0;font-size:12px;color:#64748b;">${input.store.senderEmail || ""}</p>
                </td>
                <td style="vertical-align:top;text-align:right;">
                  <span style="display:inline-block;padding:4px 10px;background:#eff6ff;color:#1d4ed8;font-size:11px;font-weight:700;letter-spacing:0.1em;text-transform:uppercase;border-radius:9999px;">Purchase Order</span>
                  <h1 style="margin:6px 0 2px 0;font-size:22px;color:#0f172a;font-family:monospace;">#${input.poNumber}</h1>
                  <p style="margin:0;font-size:12px;color:#64748b;">Date: ${issueDateFormatted}</p>
                  ${expectedDateFormatted ? `<p style="margin:2px 0 0 0;font-size:12px;color:#2563eb;font-weight:600;">Expected: ${expectedDateFormatted}</p>` : ""}
                </td>
              </tr>
            </table>
          </td>
        </tr>

        <!-- Greeting & Info Blocks -->
        <tr>
          <td style="padding:20px 28px 12px 28px;font-size:14px;color:#334155;">
            <p style="margin:0 0 16px 0;">Dear <strong>${greetingName}</strong>,</p>
            <p style="margin:0 0 16px 0;">Please find below the official purchase order / invoice details from <strong>${input.store.name}</strong>. Please confirm receipt and estimated dispatch date at your earliest convenience.</p>

            <table role="presentation" style="width:100%;margin:16px 0;background:#f8fafc;border-radius:12px;border:1px solid #e2e8f0;padding:14px;">
              <tr>
                <td style="width:50%;vertical-align:top;padding:4px 12px;">
                  <p style="margin:0 0 4px 0;font-size:11px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#94a3b8;">Vendor</p>
                  <p style="margin:0;font-weight:700;color:#0f172a;font-size:13px;">${input.vendorName}</p>
                  ${input.vendorContactName ? `<p style="margin:2px 0 0 0;font-size:12px;color:#475569;">${input.vendorContactName}</p>` : ""}
                  ${input.vendorAddress ? `<p style="margin:2px 0 0 0;font-size:12px;color:#475569;">${input.vendorAddress}</p>` : ""}
                  ${input.vendorPhone ? `<p style="margin:2px 0 0 0;font-size:12px;color:#475569;">${input.vendorPhone}</p>` : ""}
                </td>
                <td style="width:50%;vertical-align:top;padding:4px 12px;border-left:1px solid #e2e8f0;">
                  <p style="margin:0 0 4px 0;font-size:11px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#94a3b8;">Ship / Deliver To</p>
                  <p style="margin:0;font-weight:700;color:#0f172a;font-size:13px;">${input.store.name}</p>
                  ${destinationAddress ? `<p style="margin:2px 0 0 0;font-size:12px;color:#475569;">${destinationAddress}</p>` : `<p style="margin:2px 0 0 0;font-size:12px;color:#94a3b8;font-style:italic;">Main Delivery Dock</p>`}
                </td>
              </tr>
            </table>
          </td>
        </tr>

        <!-- Line Items Table -->
        <tr>
          <td style="padding:12px 28px;">
            <table role="presentation" style="width:100%;border-collapse:collapse;">
              <thead>
                <tr style="background:#f1f5f9;border-bottom:2px solid #cbd5e1;">
                  <th style="padding:10px;text-align:left;font-size:11px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:#475569;">Item / Description</th>
                  <th style="padding:10px;text-align:center;font-size:11px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:#475569;width:60px;">Qty</th>
                  <th style="padding:10px;text-align:right;font-size:11px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:#475569;width:110px;">Unit Cost</th>
                  <th style="padding:10px;text-align:right;font-size:11px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:#475569;width:120px;">Total</th>
                </tr>
              </thead>
              <tbody>
                ${itemsRows}
              </tbody>
            </table>
          </td>
        </tr>

        <!-- Totals & Notes -->
        <tr>
          <td style="padding:16px 28px 24px 28px;">
            <table role="presentation" style="width:100%;">
              <tr>
                <td style="vertical-align:top;width:55%;padding-right:20px;">
                  ${
                    input.notes
                      ? `
                        <div style="background:#f8fafc;padding:12px;border-radius:8px;border:1px solid #e2e8f0;">
                          <p style="margin:0 0 4px 0;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;color:#64748b;">Special Instructions / Notes</p>
                          <p style="margin:0;font-size:12px;color:#334155;line-height:1.5;">${input.notes}</p>
                        </div>
                      `
                      : ""
                  }
                </td>
                <td style="vertical-align:top;width:45%;">
                  <table role="presentation" style="width:100%;font-size:13px;">
                    <tr>
                      <td style="padding:4px 0;color:#64748b;">Subtotal:</td>
                      <td style="padding:4px 0;text-align:right;font-weight:600;color:#0f172a;">${formatMoney(input.currency, input.subtotal)}</td>
                    </tr>
                    ${
                      input.tax > 0
                        ? `
                          <tr>
                            <td style="padding:4px 0;color:#64748b;">Tax:</td>
                            <td style="padding:4px 0;text-align:right;font-weight:600;color:#0f172a;">${formatMoney(input.currency, input.tax)}</td>
                          </tr>
                        `
                        : ""
                    }
                    ${
                      input.shipping > 0
                        ? `
                          <tr>
                            <td style="padding:4px 0;color:#64748b;">Shipping / Freight:</td>
                            <td style="padding:4px 0;text-align:right;font-weight:600;color:#0f172a;">${formatMoney(input.currency, input.shipping)}</td>
                          </tr>
                        `
                        : ""
                    }
                    <tr style="border-top:2px solid #0f172a;">
                      <td style="padding:10px 0 0 0;font-size:15px;font-weight:800;color:#0f172a;">Total:</td>
                      <td style="padding:10px 0 0 0;font-size:16px;font-weight:800;text-align:right;color:#0f172a;">${formatMoney(input.currency, input.total)}</td>
                    </tr>
                  </table>
                </td>
              </tr>
            </table>
          </td>
        </tr>

        <!-- Footer -->
        <tr>
          <td style="padding:20px 28px;background:#f8fafc;border-top:1px solid #e2e8f0;text-align:center;font-size:12px;color:#64748b;">
            <p style="margin:0 0 4px 0;">This purchase order was generated by <strong>${input.store.name}</strong>.</p>
            ${
              replyTo
                ? `<p style="margin:0;">For any questions, reply to this email or write to <a href="mailto:${replyTo}" style="color:#2563eb;text-decoration:none;">${replyTo}</a>.</p>`
                : ""
            }
          </td>
        </tr>
      </table>
    </div>
  `;

  const payload: any = {
    from,
    to: input.to,
    subject: `Purchase Order #${input.poNumber} from ${input.store.name}`,
    html,
  };

  if (replyTo) {
    payload.replyTo = replyTo;
    payload.reply_to = replyTo;
  }

  return await resend.emails.send(payload);
}

export type BroadcastEmailRecipient = {
  email: string;
  firstName?: string | null;
  lastName?: string | null;
};

export type BroadcastEmailInput = {
  store: StoreEmailConfig;
  recipients: BroadcastEmailRecipient[];
  subject: string;
  preheader?: string;
  messageHtml: string;
  ctaText?: string;
  ctaUrl?: string;
};

export async function sendCustomerBroadcastEmail(input: BroadcastEmailInput) {
  const { store, recipients, subject, preheader, messageHtml, ctaText, ctaUrl } = input;
  const theme = buildEmailBrandingStyles(store.mainColor);
  const appBaseUrl = resolveAppBaseUrl();
  const targetCtaUrl = ctaUrl?.trim() || `${appBaseUrl}/storefront/${store.slug}`;
  const targetCtaLabel = ctaText?.trim() || "";

  let sentCount = 0;
  let failedCount = 0;
  const failedEmails: string[] = [];

  for (const recipient of recipients) {
    const greeting = recipient.firstName ? `Hola ${recipient.firstName},` : "";
    const html = `
      <div style="margin:0;padding:24px;background:#f8fafc;font-family:Arial,Helvetica,sans-serif;color:#0f172a;">
        <table role="presentation" style="max-width:620px;width:100%;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e2e8f0;box-shadow:0 4px 12px rgba(15,23,42,0.04);">
          ${preheader ? `<tr><td style="display:none;font-size:1px;color:#f8fafc;line-height:1px;max-height:0px;max-width:0px;opacity:0;overflow:hidden;">${preheader}</td></tr>` : ""}
          <!-- Header Branding -->
          <tr>
            <td style="padding:28px 28px 12px 28px;border-bottom:1px solid #f1f5f9;">
              <p style="margin:0 0 6px 0;font-size:11px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#64748b;">${store.name}</p>
              <h1 style="margin:0;font-size:22px;line-height:1.3;font-weight:800;color:#0f172a;">${subject}</h1>
            </td>
          </tr>
          <!-- Body Content -->
          <tr>
            <td style="padding:24px 28px;font-size:15px;line-height:1.65;color:#334155;">
              ${greeting ? `<p style="margin:0 0 16px 0;font-weight:600;color:#0f172a;">${greeting}</p>` : ""}
              <div style="margin:0 0 24px 0;white-space:pre-wrap;">${messageHtml}</div>
              ${targetCtaLabel ? `
                <p style="margin:28px 0 12px 0;">
                  <a href="${targetCtaUrl}" style="${theme.button};display:inline-block;padding:12px 28px;text-decoration:none;border-radius:10px;font-weight:700;font-size:14px;">${targetCtaLabel}</a>
                </p>
              ` : ""}
            </td>
          </tr>
          <!-- Footer -->
          <tr>
            <td style="padding:16px 28px 24px 28px;background:#f8fafc;border-top:1px solid #e2e8f0;font-size:11px;color:#94a3b8;line-height:1.5;">
              <p style="margin:0 0 4px 0;">Has recibido esta comunicación porque eres cliente registrado de <strong>${store.name}</strong>.</p>
              <p style="margin:0;">Para dudas o consultas puedes responder directamente a este correo.</p>
            </td>
          </tr>
        </table>
      </div>
    `;

    try {
      if (!resend) {
        console.log(`[SIMULATED_BROADCAST_EMAIL] To: ${recipient.email} | Subject: ${subject}`);
        sentCount++;
      } else {
        const payload: any = {
          from: getFromHeader(store),
          to: recipient.email,
          subject,
          html,
        };
        const replyTo = getReplyTo(store);
        if (replyTo) {
          payload.replyTo = replyTo;
          payload.reply_to = replyTo;
        }
        await resend.emails.send(payload);
        sentCount++;
      }
    } catch (err) {
      console.error(`Failed to send broadcast email to ${recipient.email}:`, err);
      failedCount++;
      failedEmails.push(recipient.email);
    }
  }

  return {
    total: recipients.length,
    sentCount,
    failedCount,
    failedEmails,
  };
}

export type AbandonedCartRecoveryEmailInput = {
  to: string;
  customerName?: string | null;
  customMessage?: string | null;
  store: {
    name: string;
    slug: string;
    senderName?: string | null;
    senderEmail?: string | null;
    replyToEmail?: string | null;
  };
  currency: string;
  subtotal: number;
  items: Array<{ title: string; quantity: number; price: number }>;
};

export async function sendAbandonedCartRecoveryEmail(
  input: AbandonedCartRecoveryEmailInput,
): Promise<{ simulated: boolean }> {
  const customerName = escapeHtml(input.customerName?.trim() || "there");
  const storeUrl = `${resolveAppBaseUrl()}/store/${encodeURIComponent(input.store.slug)}`;
  const itemRows = input.items
    .map(
      (item) => `
        <tr>
          <td style="padding:10px 8px;border-bottom:1px solid #e2e8f0;font-weight:600;color:#0f172a;">${escapeHtml(item.title)}</td>
          <td style="padding:10px 8px;border-bottom:1px solid #e2e8f0;text-align:center;color:#475569;">${item.quantity}</td>
          <td style="padding:10px 8px;border-bottom:1px solid #e2e8f0;text-align:right;color:#0f172a;">${formatMoney(input.currency, item.price * item.quantity)}</td>
        </tr>
      `,
    )
    .join("");

  const customNoteHtml = input.customMessage?.trim()
    ? `<p style="margin:0 0 16px 0;padding:12px 14px;background:#f8fafc;border-left:3px solid #0f172a;color:#334155;font-size:14px;">${escapeHtml(input.customMessage.trim())}</p>`
    : "";

  const html = `
    <div style="font-family:Inter,Arial,sans-serif;max-width:640px;margin:0 auto;padding:24px;color:#0f172a;">
      <h2 style="margin:0 0 8px;">You left items in your cart at ${escapeHtml(input.store.name)}</h2>
      <p style="margin:0 0 16px;color:#475569;">Hi ${customerName}, your selected items are still waiting for you:</p>
      ${customNoteHtml}
      <table style="width:100%;border-collapse:collapse;font-size:14px;margin-bottom:16px;">
        <thead>
          <tr style="background:#f8fafc;text-align:left;">
            <th style="padding:10px 8px;">Item</th>
            <th style="padding:10px 8px;text-align:center;">Qty</th>
            <th style="padding:10px 8px;text-align:right;">Total</th>
          </tr>
        </thead>
        <tbody>${itemRows}</tbody>
      </table>
      <p style="margin:4px 0 20px;text-align:right;font-size:16px;"><strong>Cart Subtotal: ${formatMoney(input.currency, input.subtotal)}</strong></p>
      <div style="text-align:center;margin:24px 0;">
        <a href="${storeUrl}" style="display:inline-block;background:#0f172a;color:#ffffff;text-decoration:none;font-weight:700;font-size:14px;padding:12px 24px;border-radius:8px;">Return to ${escapeHtml(input.store.name)}</a>
      </div>
      <p style="margin:24px 0 0;font-size:11px;color:#94a3b8;">Powered by Prado Commerce</p>
    </div>
  `;

  const subject = `Complete your purchase at ${input.store.name}`;

  if (!resend) {
    console.log(`[SIMULATED_ABANDONED_CART_EMAIL] To: ${input.to} | Subject: ${subject}`);
    return { simulated: true };
  }

  await resend.emails.send({
    from: `${input.store.senderName?.trim() || input.store.name} <${SENDER_FROM_EMAIL}>`,
    to: input.to,
    replyTo: input.store.replyToEmail?.trim() || input.store.senderEmail?.trim() || undefined,
    subject,
    html,
  });

  return { simulated: false };
}



