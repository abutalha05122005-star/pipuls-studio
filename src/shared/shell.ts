/** Quotes one argument for a POSIX shell. */
export const quote = (value: string): string => `'${value.replaceAll("'", `'\\''`)}'`;

/**
 * The command line that runs a command as root, as you would type it.
 * "sudo a && b" would only run a as root, so anything longer than one plain command gets a shell of its own.
 */
export function asRoot(command: string): string {
  if (/^\s*sudo\s/.test(command)) return command;
  const unquoted = command.replace(/'[^']*'|"(?:\\[^]|[^"\\`$])*"|\\[^]/g, '');
  return /[;&|<>\n`()]/.test(unquoted) ? `sudo sh -c ${quote(command)}` : `sudo ${command.trimStart()}`;
}
