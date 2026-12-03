import nodemailer from 'nodemailer';

const transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: {
        user: process.env.SMTP_EMAIL,
        pass: process.env.SMTP_PASSWORD
    }
});

export async function sendOTPEmail(email, code) {
    await transporter.sendMail({
        from: `"CampusCore Security" <${process.env.SMTP_EMAIL}>`,
        to: email,
        subject: 'CampusCore Login Verification',
        text: `Your verification code is: ${code}.

This code expires in 5 minutes.

Do not share this code with anyone.`
    });
}