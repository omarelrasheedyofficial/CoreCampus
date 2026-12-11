export async function sendOTPEmail(email, code) {

    const credentials = Buffer
        .from(`${process.env.MAILJET_API_KEY}:${process.env.MAILJET_API_SECRET}`)
        .toString('base64');

    const response = await fetch(
        'https://api.mailjet.com/v3.1/send',
        {
            method: 'POST',

            headers: {
                authorization: `Basic ${credentials}`,
                'content-type': 'application/json'
            },

            body: JSON.stringify({
                Messages: [{
                    From: {
                        Email: process.env.SMTP_EMAIL,
                        Name: 'CampusCore Security'
                    },

                    To: [{ Email: email }],

                    Subject: 'CampusCore Login Verification',

                    TextPart: `Your verification code is: ${code}.

This code expires in 5 minutes.
Do not share this code with anyone.`
                }]
            }),

            signal: AbortSignal.timeout(15000)
        }
    );

    if (!response.ok) {
        throw new Error('Unable to send verification email.');
    }
}