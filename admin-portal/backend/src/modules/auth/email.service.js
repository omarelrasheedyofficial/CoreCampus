import nodemailer from 'nodemailer';

const SUBJECT = 'CampusCore Login Verification';

function bodyText(code) {
    return `Your verification code is: ${code}.

This code expires in 5 minutes.

Do not share this code with anyone.`;
}

// Hosts like Railway block outbound SMTP, so prefer an HTTPS email API when a key is set.
async function sendViaBrevo(email, code) {
    const response = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
            'api-key': process.env.BREVO_API_KEY,
            'content-type': 'application/json',
            accept: 'application/json'
        },
        body: JSON.stringify({
            sender: { name: 'CampusCore Security', email: process.env.SMTP_EMAIL },
            to: [{ email }],
            subject: SUBJECT,
            textContent: bodyText(code)
        }),
        signal: AbortSignal.timeout(15000)
    });

    if (!response.ok) {
        const detail = await response.text().catch(() => '');
        throw new Error(`Brevo email failed (${response.status}): ${detail}`);
    }
}

async function sendViaSmtp(email, code) {
    const transporter = nodemailer.createTransport({
        service: 'gmail',
        auth: {
            user: process.env.SMTP_EMAIL,
            pass: process.env.SMTP_PASSWORD
        }
    });

    await transporter.sendMail({
        from: `"CampusCore Security" <${process.env.SMTP_EMAIL}>`,
        to: email,
        subject: SUBJECT,
        text: bodyText(code)
    });
}

export async function sendOTPEmail(email, code) {
    if (process.env.BREVO_API_KEY) return sendViaBrevo(email, code);
    return sendViaSmtp(email, code);
}
