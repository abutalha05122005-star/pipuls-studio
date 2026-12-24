/** Quotes one argument for a POSIX shell. */
export const quote = (value: string): string => `'${value.replaceAll("'", `'\\''`)}'`;

/**
 * Debian leaves the sbin folders out of PATH for non-login shells, which hides tools such as iw and nmap.
 * With sudo, some systems leave out /usr/local/bin, where a pinctrl built from source ends up.
 */
const ENVIRONMENT = 'LC_ALL=C; PATH="$PATH:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"; export LC_ALL PATH;';

/** Runs a script with plain sh, whatever login shell the user has. */
export const inSh = (script: string): string => `sh -c ${quote(`${ENVIRONMENT} ${script}`)}`;
