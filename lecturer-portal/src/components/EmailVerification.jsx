import { useRef, useState } from 'react';
import { ArrowLeft, Clock, Mail, ShieldCheck } from 'lucide-react';
import { sendOTP, verifyOTP } from '../api/emailOtp.api.js';
import { THIS_PORTAL_NAME } from '../config/portals.js';
import './EmailVerification.css';
import Alert from './Alert.jsx';

const CODE_LENGTH = 6;

export default function EmailVerification({ onVerified, onCancel }) {

    const [digits, setDigits] = useState(Array(CODE_LENGTH).fill(''));
    const [message, setMessage] = useState('');
    const [error, setError] = useState('');
    const [loading, setLoading] = useState(false);
    const [sent, setSent] = useState(false);

    const inputs = useRef([]);

    const code = digits.join('');

    function focusBox(index) {
        inputs.current[
            Math.max(0, Math.min(CODE_LENGTH - 1, index))
        ]?.focus();
    }

    function handleChange(index, value) {
        const clean = value.replace(/\D/g, '');

        if (!clean) return;

        const next = [...digits];

        clean
            .split('')
            .slice(0, CODE_LENGTH - index)
            .forEach((d, i) => {
                next[index + i] = d;
            });

        setDigits(next);
        focusBox(index + clean.length);
    }

    function handleKeyDown(index, event) {

        if (event.key === 'Backspace') {
            event.preventDefault();

            const next = [...digits];

            if (next[index]) {
                next[index] = '';
                setDigits(next);

            } else if (index > 0) {
                next[index - 1] = '';
                setDigits(next);
                focusBox(index - 1);
            }

        } else if (event.key === 'ArrowLeft') {
            focusBox(index - 1);

        } else if (event.key === 'ArrowRight') {
            focusBox(index + 1);

        } else if (
            event.key === 'Enter' &&
            code.length === CODE_LENGTH &&
            !loading
        ) {
            event.preventDefault();
            handleVerify();
        }
    }

    async function handleSend() {

        if (loading) return;

        setLoading(true);
        setError('');
        setMessage('');

        try {
            await sendOTP();

            setDigits(Array(CODE_LENGTH).fill(''));
            setMessage('Check your registered email for the code.');
            setSent(true);

            focusBox(0);

        } catch (err) {
            setError(err.message);

        } finally {
            setLoading(false);
        }
    }

    async function handleVerify() {

        if (loading || code.length !== CODE_LENGTH) return;

        setLoading(true);
        setError('');
        setMessage('');

        try {
            await verifyOTP(code);

            setDigits(Array(CODE_LENGTH).fill(''));

            onVerified();

        } catch (err) {
            setError(err.message);

        } finally {
            setLoading(false);
        }
    }

    return (
        <div className="login-page">

            <div className="login-panel">

                <div className="login-brand">
                    <h1>CampusCore</h1>
                    <p>{THIS_PORTAL_NAME}</p>
                </div>

                <div className="card login-card otp-card">

                    <div className="otp-icon">
                        <ShieldCheck size={30} aria-hidden="true" />
                    </div>

                    <h2 className="otp-title">
                        Verify your identity
                    </h2>

                    <p className="muted otp-subtitle">
                        An additional security step to protect your
                        CampusCore account.
                    </p>

                    <div className="otp-info">

                        <Mail size={18} aria-hidden="true" />

                        <span>
                            A verification code will be sent to your
                            registered email.
                        </span>

                    </div>

                    {error && <Alert>{error}</Alert>}

                    {message && !error && (
                        <Alert variant="info">
                            {message}
                        </Alert>
                    )}

                    <button
                        type="button"
                        className="button button-ghost button-block otp-send"
                        onClick={handleSend}
                        disabled={loading}
                    >
                        {sent
                            ? 'Resend verification code'
                            : 'Send verification code'}
                    </button>

                    <div className="otp-field">

                        <span className="otp-label">
                            Verification code
                        </span>

                        <div className="otp-boxes">

                            {digits.map((digit, index) => (

                                <input
                                    key={index}
                                    ref={(el) => {
                                        inputs.current[index] = el;
                                    }}
                                    className="otp-box"
                                    type="text"
                                    inputMode="numeric"
                                    autoComplete={
                                        index === 0
                                            ? 'one-time-code'
                                            : 'off'
                                    }
                                    aria-label={`Digit ${index + 1}`}
                                    placeholder="–"
                                    value={digit}
                                    onChange={(e) =>
                                        handleChange(index, e.target.value)
                                    }
                                    onKeyDown={(e) =>
                                        handleKeyDown(index, e)
                                    }
                                    onFocus={(e) =>
                                        e.target.select()
                                    }
                                />

                            ))}

                        </div>

                        <p className="otp-expiry">

                            <Clock
                                size={13}
                                aria-hidden="true"
                            />

                            {' '}Code expires after 5 minutes

                        </p>

                    </div>

                    <button
                        type="button"
                        className="button button-primary button-block"
                        onClick={handleVerify}
                        disabled={
                            loading || code.length !== CODE_LENGTH
                        }
                    >

                        <ShieldCheck
                            size={18}
                            aria-hidden="true"
                        />

                        {loading
                            ? 'Please wait…'
                            : 'Verify and continue'}

                    </button>

                    <hr className="otp-divider" />

                    <button
                        type="button"
                        className="otp-cancel"
                        onClick={onCancel}
                    >

                        <ArrowLeft
                            size={16}
                            aria-hidden="true"
                        />

                        Cancel and return to login

                    </button>

                </div>

            </div>

        </div>
    );
}