// The evals send household-style prompts, so they only talk to this machine.
export const requireLoopback = (host: string) => {
  if (/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?\/?$/.test(host)) return;
  console.error(`Host ${host} is not on this machine. Use a loopback address.`);
  process.exit(1);
};
