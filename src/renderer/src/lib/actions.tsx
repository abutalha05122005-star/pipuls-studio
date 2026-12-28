import { ShieldAlert } from 'lucide-react';
import type { Profile, Session } from '@shared/types';
import { api, messageOf } from './api';
import { confirm } from './dialogs';
import { refreshProfiles, toast, useStore } from './store';
import { closeTabsOf, openTab } from './terminals';

const Fingerprint = ({ label, value }: { label: string; value: string }) => (
  <div className="fingerprint">
    <span>{label}</span>
    <code>{value}</code>
  </div>
);

/** Connects to a saved device, asking about its identity the first time and whenever it changes. */
export async function connectDevice(profile: Pick<Profile, 'id' | 'name'>, accept?: string): Promise<Session | null> {
  if (useStore.getState().connecting) return null;
  useStore.setState({ connecting: profile.id });
  try {
    const result = await api('sessions:connect', { profileId: profile.id, ...(accept ? { acceptFingerprint: accept } : {}) });
    if (result.status === 'connected') {
      const { view } = useStore.getState();
      useStore.setState({ activeId: result.session.id, view: view === 'devices' ? 'workspace' : view });
      void refreshProfiles();
      openTab(result.session.id);
      return result.session;
    }

    useStore.setState({ connecting: null });
    if (result.status === 'unknown-host') {
      const yes = await confirm({
        title: `First time connecting to ${profile.name}`,
        action: 'Trust and connect',
        careful: true,
        body: (
          <>
            <p>
              PiPulse has not seen this device before. If you want to be certain it is yours, compare this fingerprint with the one the device shows for{' '}
              <code>ssh-keygen -lf /etc/ssh/ssh_host_{result.keyType.replace(/^ssh-/, '').replace(/^ecdsa.*/, 'ecdsa')}_key.pub</code>.
            </p>
            <Fingerprint label={`${result.host}:${result.port}, ${result.keyType}`} value={result.fingerprint} />
            <p className="muted">Nothing secret has been sent yet. PiPulse remembers this fingerprint and warns you if it ever changes.</p>
          </>
        )
      });
      return yes ? await connectDevice(profile, result.fingerprint) : null;
    }

    const yes = await confirm({
      title: 'This device’s identity has changed',
      action: 'Replace the saved identity',
      danger: true,
      body: (
        <>
          <p className="callout callout-bad">
            <ShieldAlert size={18} aria-hidden />
            <span>
              {result.host}:{result.port} is not showing the key PiPulse saved. That is normal if you reinstalled the device or another one now uses this address. If neither is true, someone may be intercepting the connection.
            </span>
          </p>
          <Fingerprint label="Saved" value={result.expected} />
          <Fingerprint label="Shown now" value={result.fingerprint} />
          <p className="muted">Nothing secret has been sent.</p>
        </>
      )
    });
    if (!yes) return null;
    const saved = (await api('hosts:list')).find((h) => h.host === result.host.toLowerCase() && h.port === result.port);
    if (saved) await api('hosts:remove', { id: saved.id });
    return await connectDevice(profile, result.fingerprint);
  } catch (err) {
    toast('error', messageOf(err));
    return null;
  } finally {
    useStore.setState({ connecting: null });
  }
}

export async function disconnectDevice(session: Session): Promise<void> {
  const busy = useStore.getState().transfers.some((t) => t.sessionId === session.id && t.finishedAt === null);
  if (busy && !(await confirm({ title: `Disconnect ${session.name}?`, body: 'Files are still being copied. They will stop.', action: 'Disconnect', danger: true }))) return;
  closeTabsOf(session.id);
  await api('sessions:disconnect', { sessionId: session.id });
}

export async function powerAction(session: Session, action: 'reboot' | 'poweroff'): Promise<boolean> {
  return confirm({
    title: action === 'reboot' ? `Restart ${session.name}?` : `Shut down ${session.name}?`,
    body: action === 'reboot' ? 'Everything running on it stops. You can reconnect in about a minute.' : 'Everything running on it stops. To start it again you need to press its power button or plug its power back in.',
    action: action === 'reboot' ? 'Restart' : 'Shut down',
    danger: true
  });
}
