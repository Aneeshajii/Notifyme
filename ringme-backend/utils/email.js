const jwt = require('jsonwebtoken');

const { JWT_SECRET } = require('../middleware/auth');

const isProduction = () => process.env.NODE_ENV === 'production';

const sendVerificationEmail = async (user) => {
    const token = jwt.sign(
        { userId: user.id, email: user.email, type: 'email_verification' },
        JWT_SECRET,
        { expiresIn: '1h' }
    );

    const WEB_URL = process.env.WEB_URL && !process.env.WEB_URL.includes('localhost')
        ? process.env.WEB_URL
        : 'https://notifymehh.vercel.app';
    const verificationUrl = `${WEB_URL}/verify-email#token=${token}`;

    const htmlContent = `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #eee; border-radius: 10px;">
            <h2 style="color: #0f172a;">Welcome to GetNotify!</h2>
            <p style="color: #334155; font-size: 16px;">Please verify your email address to unlock full access to GetNotify features.</p>
            <div style="text-align: center; margin: 30px 0;">
                <a href="${verificationUrl}" style="background-color: #3b82f6; color: white; padding: 14px 28px; text-decoration: none; border-radius: 6px; font-weight: bold; font-size: 16px;">Verify Email Address</a>
            </div>
            <p style="color: #64748b; font-size: 14px;">Or copy and paste this link into your browser:</p>
            <p style="color: #64748b; font-size: 14px; word-break: break-all;">${verificationUrl}</p>
            <hr style="border: none; border-top: 1px solid #eee; margin: 30px 0;" />
            <p style="color: #94a3b8; font-size: 12px; text-align: center;">If you didn't create this account, you can safely ignore this email.</p>
        </div>
    `;

    try {
        if (!process.env.SMTP_PASS) {
            if (isProduction()) {
                throw new Error('Email service is not configured on the server.');
            }
            console.warn('[DEV MODE] SMTP_PASS not set; skipping verification email delivery.');
            return true;
        }

        const response = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${process.env.SMTP_PASS}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                from: process.env.SMTP_FROM || 'GetNotify <onboarding@resend.dev>',
                to: user.email,
                subject: 'Verify your GetNotify email address',
                html: htmlContent
            })
        });

        if (!response.ok) {
            const errorText = await response.text();
            throw new Error(`Resend API error: ${response.status} ${errorText}`);
        }

        return true;
    } catch (error) {
        console.error('Failed to send verification email:', error.message);
        throw error;
    }
};

const sendOTPEmail = async (email, otp) => {
    const htmlContent = `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #eee; border-radius: 10px;">
            <h2 style="color: #0f172a;">Welcome to GetNotify!</h2>
            <p style="color: #334155; font-size: 16px;">Please enter the following 6-digit code to complete your registration.</p>
            <div style="text-align: center; margin: 30px 0;">
                <div style="background-color: #f1f5f9; color: #0f172a; padding: 20px; border-radius: 6px; font-weight: bold; font-size: 32px; letter-spacing: 5px;">${otp}</div>
            </div>
            <p style="color: #64748b; font-size: 14px;">This code will expire in 15 minutes.</p>
            <hr style="border: none; border-top: 1px solid #eee; margin: 30px 0;" />
            <p style="color: #94a3b8; font-size: 12px; text-align: center;">If you didn't request this code, you can safely ignore this email.</p>
        </div>
    `;

    try {
        if (!process.env.SMTP_PASS) {
            if (isProduction()) {
                console.error('[Security] Email service not configured in production; OTP email rejected.');
                return false;
            }
            console.warn('[DEV MODE] SMTP_PASS not set; skipping registration OTP email delivery.');
            return true;
        }

        const response = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${process.env.SMTP_PASS}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                from: process.env.SMTP_FROM || 'GetNotify <onboarding@resend.dev>',
                to: email,
                subject: 'Your GetNotify Verification Code',
                html: htmlContent
            })
        });

        if (!response.ok) {
            const errBody = await response.text();
            console.error('Failed to send OTP email via Resend API:', response.status, errBody);
            return false;
        }

        return true;
    } catch (error) {
        console.error('Error sending OTP email:', error.message);
        return false;
    }
};

const sendPasswordResetEmail = async (email, otp) => {
    const htmlContent = `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #eee; border-radius: 10px;">
            <h2 style="color: #0f172a;">GetNotifye Password Reset</h2>
            <p style="color: #334155; font-size: 16px;">We received a request to reset your password. Use the following 6-digit verification code:</p>
            <div style="text-align: center; margin: 30px 0;">
                <div style="background-color: #f1f5f9; color: #4f46e5; padding: 20px; border-radius: 8px; font-weight: bold; font-size: 32px; letter-spacing: 6px;">${otp}</div>
            </div>
            <p style="color: #64748b; font-size: 14px;">This code will expire in 15 minutes. If you did not request a password reset, you can safely ignore this email.</p>
            <hr style="border: none; border-top: 1px solid #eee; margin: 30px 0;" />
            <p style="color: #94a3b8; font-size: 12px; text-align: center;">GetNotifye Security Team</p>
        </div>
    `;

    try {
        if (!process.env.SMTP_PASS) {
            if (isProduction()) {
                console.error('[Security] Email service not configured in production; password reset OTP rejected.');
                return { success: false, error: 'Email delivery service is not configured.' };
            }
            console.warn('[DEV MODE] SMTP_PASS not set; skipping password reset email delivery.');
            return { success: true };
        }

        const response = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${process.env.SMTP_PASS}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                from: process.env.SMTP_FROM || 'GetNotify <onboarding@resend.dev>',
                to: email,
                subject: 'Your GetNotifye Password Reset Code',
                html: htmlContent
            })
        });

        if (!response.ok) {
            const errBody = await response.text();
            console.error('Failed to send reset email via Resend API:', response.status, errBody);
            return { success: false, error: 'Email delivery failed. Please try again shortly.' };
        }

        return { success: true };
    } catch (error) {
        console.error('Error sending reset email:', error.message);
        return { success: false, error: 'Email delivery failed. Please try again shortly.' };
    }
};

const sendAccountDeletionEmail = async (email, otp) => {
    const htmlContent = `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #fee2e2; border-radius: 10px;">
            <h2 style="color: #dc2626;">GetNotifye Account Deletion Confirmation</h2>
            <p style="color: #334155; font-size: 16px;">We received a request to permanently delete your GetNotifye account. If you confirm, all your QR tags, messages, scan history, and account data will be permanently wiped.</p>
            <p style="color: #334155; font-size: 16px; font-weight: bold;">To proceed with deletion, enter this 6-digit confirmation code in the app:</p>
            <div style="text-align: center; margin: 30px 0;">
                <div style="background-color: #fef2f2; color: #dc2626; border: 1px solid #fecaca; padding: 20px; border-radius: 8px; font-weight: bold; font-size: 32px; letter-spacing: 6px;">${otp}</div>
            </div>
            <p style="color: #dc2626; font-size: 14px; font-weight: bold;">Warning: This action is permanent and cannot be undone.</p>
            <p style="color: #64748b; font-size: 14px;">This code will expire in 15 minutes. If you did not request account deletion, please ignore this email and secure your account immediately.</p>
            <hr style="border: none; border-top: 1px solid #eee; margin: 30px 0;" />
            <p style="color: #94a3b8; font-size: 12px; text-align: center;">GetNotifye Security Team</p>
        </div>
    `;

    try {
        if (!process.env.SMTP_PASS) {
            if (isProduction()) {
                console.error('[Security] Email service not configured in production; account deletion OTP rejected.');
                return { success: false, error: 'Email delivery service is not configured.' };
            }
            console.warn('[DEV MODE] SMTP_PASS not set; skipping account deletion email delivery.');
            return { success: true };
        }

        const response = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${process.env.SMTP_PASS}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                from: process.env.SMTP_FROM || 'GetNotify <onboarding@resend.dev>',
                to: email,
                subject: 'GetNotifye Account Deletion Confirmation Code',
                html: htmlContent
            })
        });

        if (!response.ok) {
            const errBody = await response.text();
            console.error('Failed to send account deletion email via Resend API:', response.status, errBody);
            return { success: false, error: 'Email delivery failed. Please try again shortly.' };
        }

        return { success: true };
    } catch (error) {
        console.error('Error sending account deletion email:', error.message);
        return { success: false, error: 'Email delivery failed. Please try again shortly.' };
    }
};

const sendEmailChangeOtpEmail = async (newEmail, otp) => {
    const htmlContent = `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #eee; border-radius: 10px;">
            <h2 style="color: #0f172a;">Confirm Your New GetNotifye Email</h2>
            <p style="color: #334155; font-size: 16px;">Enter the following 6-digit verification code to confirm changing your GetNotifye account email to this address:</p>
            <div style="text-align: center; margin: 30px 0;">
                <div style="background-color: #f1f5f9; color: #4f46e5; padding: 20px; border-radius: 8px; font-weight: bold; font-size: 32px; letter-spacing: 6px;">${otp}</div>
            </div>
            <p style="color: #64748b; font-size: 14px;">This code will expire in 15 minutes. If you did not request this email change, you can safely ignore this message.</p>
        </div>
    `;

    try {
        if (!process.env.SMTP_PASS) {
            if (isProduction()) {
                return { success: false, error: 'Email delivery service is not configured.' };
            }
            console.warn('[DEV MODE] SMTP_PASS not set; skipping email-change OTP delivery.');
            return { success: true };
        }

        const response = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${process.env.SMTP_PASS}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                from: process.env.SMTP_FROM || 'GetNotify <onboarding@resend.dev>',
                to: newEmail,
                subject: 'Confirm Your New GetNotifye Email Address',
                html: htmlContent
            })
        });

        if (!response.ok) {
            const errBody = await response.text();
            console.error('Failed to send email-change OTP via Resend API:', response.status, errBody);
            return { success: false, error: 'Email delivery failed. Please try again shortly.' };
        }

        return { success: true };
    } catch (error) {
        console.error('Error sending email-change OTP:', error.message);
        return { success: false, error: 'Email delivery failed. Please try again shortly.' };
    }
};

const sendEmailChangedNotice = async (oldEmail, newEmail) => {
    const htmlContent = `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #fee2e2; border-radius: 10px;">
            <h2 style="color: #dc2626;">Security Notice: Your GetNotifye Email Was Changed</h2>
            <p style="color: #334155; font-size: 16px;">The email address associated with your GetNotifye account was changed from <strong>${oldEmail}</strong> to <strong>${newEmail}</strong>, and all other active sessions have been signed out.</p>
            <p style="color: #dc2626; font-size: 15px; font-weight: bold;">If you did NOT authorize this change, contact support@getnotifye.com immediately so we can secure and restore your account.</p>
        </div>
    `;

    try {
        if (!process.env.SMTP_PASS) {
            if (isProduction()) return { success: false };
            console.warn('[DEV MODE] SMTP_PASS not set; skipping email-changed security notice.');
            return { success: true };
        }

        const response = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${process.env.SMTP_PASS}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                from: process.env.SMTP_FROM || 'GetNotify <onboarding@resend.dev>',
                to: oldEmail,
                subject: 'Security Alert: Your GetNotifye Email Address Was Changed',
                html: htmlContent
            })
        });

        return { success: response.ok };
    } catch (error) {
        console.error('Error sending email-changed notice:', error.message);
        return { success: false };
    }
};

module.exports = {
    sendVerificationEmail,
    sendOTPEmail,
    sendPasswordResetEmail,
    sendAccountDeletionEmail,
    sendEmailChangeOtpEmail,
    sendEmailChangedNotice
};
