import React, { useEffect, useRef, useState } from 'react';

interface GuardianConsentDialogProps {
  onAccept: () => void;
  onDecline: () => void;
}

/**
 * Shown before a first Google sign-in. Children use VOI HUB (Classes 1-9), so a parent or
 * guardian must read how data is handled and agree. The wording describes what the code
 * does today; the owner should have it reviewed (e.g. against the Kenya Data Protection Act,
 * 2019) and keep it in sync whenever data handling changes.
 */
const GuardianConsentDialog: React.FC<GuardianConsentDialogProps> = ({ onAccept, onDecline }) => {
  const [agreed, setAgreed] = useState(false);
  const checkboxRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    checkboxRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onDecline();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onDecline]);

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="guardian-consent-title"
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 p-6 text-slate-100 shadow-2xl"
      >
        <h2 id="guardian-consent-title" className="text-xl font-bold">
          Parent or guardian, please read
        </h2>
        <p className="mt-2 text-sm text-slate-300">
          VOI HUB teaches children about AI, networks and staying safe online. Signing in saves progress and lets
          children join a teacher&apos;s class. Here is what we do with your child&apos;s information.
        </p>

        <h3 className="mt-4 text-sm font-semibold text-white">What we keep</h3>
        <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-slate-300">
          <li>The Google account name and email used to sign in, and the display name chosen in the app.</li>
          <li>
            Learning progress: points, level, streak, badges, completed lessons, quiz scores and the class a child
            joins.
          </li>
          <li>The same progress is also kept in the browser on the device being used.</li>
        </ul>

        <h3 className="mt-4 text-sm font-semibold text-white">Who can see it</h3>
        <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-slate-300">
          <li>A teacher can see the name and progress of children who join that teacher&apos;s class.</li>
          <li>A parent can see progress after linking with the child&apos;s invite code.</li>
          <li>We do not sell information and we do not show advertising.</li>
        </ul>

        <h3 className="mt-4 text-sm font-semibold text-white">The AI helper</h3>
        <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-slate-300">
          <li>
            Lessons, practice and the Mentor chat use Google&apos;s Gemini AI. The topic and the questions a child
            types are sent to it to create an answer.
          </li>
          <li>Email addresses and phone numbers are removed from typed messages before they are sent.</li>
          <li>
            Please remind your child never to type their address, school, passwords or other private details. The AI
            can make mistakes, so check anything important with a trusted adult.
          </li>
        </ul>

        <h3 className="mt-4 text-sm font-semibold text-white">Your choices</h3>
        <p className="mt-1 text-sm text-slate-300">
          Children can learn without signing in, but progress then stays only on that device and AI features and
          classes are unavailable. To ask about or remove a child&apos;s information, contact the person who runs VOI
          HUB for your school.
        </p>

        <label className="mt-5 flex cursor-pointer items-start gap-3 rounded-xl border border-slate-700 bg-slate-800/60 p-3 text-sm">
          <input
            ref={checkboxRef}
            type="checkbox"
            checked={agreed}
            onChange={(e) => setAgreed(e.target.checked)}
            className="mt-0.5 h-5 w-5 shrink-0 accent-emerald-500"
          />
          <span>
            I am a parent or guardian, or a parent or guardian has read this and agrees to my child using VOI HUB with
            a Google account.
          </span>
        </label>

        <div className="mt-5 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={onDecline}
            className="rounded-xl border border-slate-600 px-4 py-2 text-sm font-medium text-slate-200 hover:bg-slate-800"
          >
            Not now
          </button>
          <button
            type="button"
            disabled={!agreed}
            onClick={onAccept}
            className="rounded-xl bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Agree and continue with Google
          </button>
        </div>
      </div>
    </div>
  );
};

export default GuardianConsentDialog;
