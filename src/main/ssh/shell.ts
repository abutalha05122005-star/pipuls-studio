import { quote } from '@shared/shell';

export { quote };

/**
 * Debian leaves the sbin folders out of PATH for non-login shells, which hides tools such as iw and nmap.
 * With sudo, some systems leave out /usr/local/bin, where a pinctrl built from source ends up.
 */
const TOOLS = 'PATH="$PATH:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"; export PATH;';
const ENVIRONMENT = `LC_ALL=C; export LC_ALL; ${TOOLS}`;

/** The start of a script that throws its input away up to and including this line. */
export const skipTo = (marker: string): string => `while IFS= read -r line; do [ "$line" = ${marker} ] && break; done;`;

const LEADING_SUDO = /^\s*sudo\s+(?=[^-\s])/;
/** Looks for sudo where a command can start, so "grep sudo file" does not count. */
export const usesSudo = (line: string): boolean => /(^|[;&|(`{!\n]|\b(then|do|else|time|exec|xargs|env|nohup)\b)\s*sudo\s/.test(line);
export const withoutSudo = (line: string): string => line.replace(LEADING_SUDO, '');
/** Lets a sudo at the start of a line find the same tools as PiPulse's own scripts. The rest of the line stays as typed. */
export const widenSudo = (line: string): string => line.replace(LEADING_SUDO, () => `sudo sh -c ${quote(`${TOOLS} exec env "$@"`)} sh `);

/** Runs a script with plain sh, whatever login shell the user has. */
export const inSh = (script: string): string => `sh -c ${quote(`${ENVIRONMENT} ${script}`)}`;
