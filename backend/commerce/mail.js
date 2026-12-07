// Correos transaccionales (SMTP con nodemailer): verificación de correo, recuperación de contraseña y avisos de
// dominio personalizado. HTML simple y accesible, sin imágenes externas. Variables: SMTP_HOST, SMTP_PORT, SMTP_USER,
// SMTP_PASS, MAIL_FROM. Sin SMTP configurado el envío falla y quien llama decide si lo ignora (el registro lo ignora).
import nodemailer from "nodemailer";

let transporter;
const getTransporter = () =>
  (transporter ??= nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT) || 587,
    secure: process.env.SMTP_PORT === "465",
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
  }));

export const escapeHtml = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export const layout = ({ heading, body, ctaLabel, ctaUrl, note }) => `<!doctype html><html lang="es"><body style="margin:0;background:#f4f7f6;font-family:Segoe UI,Arial,sans-serif;color:#17211f">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" style="max-width:520px;background:#fff;border-radius:16px;padding:32px">
<tr><td><h1 style="margin:0 0 12px;font-size:22px">${escapeHtml(heading)}</h1><p style="margin:0 0 20px;font-size:15px;line-height:1.55;color:#55615e">${body}</p>
${ctaUrl ? `<p style="margin:0 0 20px"><a href="${escapeHtml(ctaUrl)}" style="display:inline-block;background:#1ebaa2;color:#fff;text-decoration:none;font-weight:600;padding:12px 22px;border-radius:999px">${escapeHtml(ctaLabel)}</a></p>` : ""}
${note ? `<p style="margin:0;font-size:12px;color:#8a9693">${escapeHtml(note)}</p>` : ""}</td></tr></table></td></tr></table></body></html>`;

export const sendMail = ({ to, subject, content }) => getTransporter().sendMail({ from: process.env.MAIL_FROM, to, subject, html: content });

export const sendVerificationEmail = ({ to, verifyUrl }) =>
  sendMail({ to, subject: "Verifica tu correo", content: layout({ heading: "Verifica tu correo electrónico", body: "Confirma que este correo es tuyo para asegurar tu cuenta y recibir avisos importantes.", ctaLabel: "Verificar mi correo", ctaUrl: verifyUrl, note: "Si no reconoces esta acción, ignora este mensaje. El enlace vence en 48 horas." }) });

export const sendPasswordResetEmail = ({ to, resetUrl }) =>
  sendMail({ to, subject: "Restablece tu contraseña", content: layout({ heading: "Restablece tu contraseña", body: "Recibimos una solicitud para crear una contraseña nueva.", ctaLabel: "Crear contraseña nueva", ctaUrl: resetUrl, note: "Si no fuiste tú, ignora este mensaje. El enlace vence en 2 horas." }) });

export const sendCustomDomainEmail = ({ to, name, hostname, kind, reason }) =>
  sendMail({
    to,
    subject: kind === "active" ? `Tu dominio ${hostname} ya está activo` : `Hay un problema con tu dominio ${hostname}`,
    content: layout(
      kind === "active"
        ? { heading: "¡Tu dominio ya está activo!", body: `Hola ${escapeHtml(name)}: <strong>${escapeHtml(hostname)}</strong> ya muestra tu tienda con HTTPS.` }
        : { heading: "Hay un problema con tu dominio", body: `Hola ${escapeHtml(name)}: no pudimos validar <strong>${escapeHtml(hostname)}</strong>. ${escapeHtml(reason ?? "Revisa el registro DNS.")}`, note: "Revisamos de nuevo cada hora hasta que se arregle." },
    ),
  });
