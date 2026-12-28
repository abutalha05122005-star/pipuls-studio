import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button, Field, Modal, TextInput } from '../components/ui';
import { api, messageOf } from './api';
import { ask, isCode } from './store';

/** With `danger` or `careful`, a quick press of Enter means no. */
export async function confirm(o: { title: string; body: ReactNode; action: string; danger?: boolean; careful?: boolean }): Promise<boolean> {
  const answer = await ask<true>((done) => (
    <Modal
      title={o.title}
      onClose={() => done(null)}
      onSubmit={() => done(true)}
      footer={
        <>
          <Button data-start={o.danger || o.careful || undefined} onClick={() => done(null)}>
            Cancel
          </Button>
          <Button type="submit" kind={o.danger ? 'danger' : 'primary'}>
            {o.action}
          </Button>
        </>
      }
    >
      {typeof o.body === 'string' ? <p>{o.body}</p> : o.body}
    </Modal>
  ));
  return answer === true;
}

/** Says something that needs no answer. */
export async function tell(title: string, body: ReactNode): Promise<void> {
  await ask<true>((done) => (
    <Modal
      title={title}
      onClose={() => done(null)}
      onSubmit={() => done(true)}
      footer={
        <Button type="submit" kind="primary">
          OK
        </Button>
      }
    >
      {body}
    </Modal>
  ));
}

function PromptDialog(o: { title: string; label: string; initial: string; action: string; secret?: boolean; hint?: ReactNode; submit: (value: string) => Promise<void>; onClose: () => void }) {
  const [value, setValue] = useState(o.initial);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // Select the name but not the extension, like Explorer does.
    const dot = o.initial.lastIndexOf('.');
    if (o.initial) input.current?.setSelectionRange(0, dot > 0 ? dot : o.initial.length);
  }, []);
  return (
    <Modal
      title={o.title}
      onClose={o.onClose}
      onSubmit={async () => {
        if (!value || busy) return;
        setBusy(true);
        setError('');
        try {
          await o.submit(value);
        } catch (err) {
          setError(messageOf(err));
          setBusy(false);
          if (o.secret) setValue('');
          input.current?.focus();
        }
      }}
      footer={
        <>
          <Button onClick={o.onClose}>Cancel</Button>
          <Button type="submit" kind="primary" busy={busy} disabled={!value}>
            {o.action}
          </Button>
        </>
      }
    >
      <Field label={o.label} hint={o.hint}>
        <TextInput ref={input} type={o.secret ? 'password' : 'text'} value={value} onChange={(e) => setValue(e.target.value)} />
      </Field>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </Modal>
  );
}

/** Asks for one value and keeps the dialog open, with the reason, until it is accepted. */
export const prompt = (o: { title: string; label: string; initial?: string; action: string; secret?: boolean; hint?: ReactNode; submit: (value: string) => Promise<unknown> }): Promise<true | null> =>
  ask<true>((done) => (
    <PromptDialog
      {...o}
      initial={o.initial ?? ''}
      submit={async (value) => {
        await o.submit(value);
        done(true);
      }}
      onClose={() => done(null)}
    />
  ));

/**
 * Runs a request that may need the sudo password. When it does, asks for it and tries again.
 * Returns undefined when the user cancels.
 */
export async function withSudo<T>(sessionId: string, work: () => Promise<T>): Promise<T | undefined> {
  try {
    return await work();
  } catch (err) {
    if (!isCode(err, 'sudo-password')) throw err;
    const given = await prompt({
      title: 'Administrator password',
      label: 'Your sudo password on this device',
      action: 'Continue',
      secret: true,
      hint: 'PiPulse keeps it in memory until you disconnect. It is not saved.',
      submit: (password) => api('sessions:sudoPassword', { sessionId, password })
    });
    return given ? work() : undefined;
  }
}
