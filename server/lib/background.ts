/**
 * Tâches asynchrones déclenchées sans bloquer la réponse HTTP (alertes admin, notifications…).
 * En serverless (Netlify Functions), `drainBackgroundTasks()` est passé à `context.waitUntil()`
 * pour que l'exécution ne soit pas gelée avant la fin de l'envoi APNs / SMTP.
 */
const pending = new Set<Promise<unknown>>();

export function runInBackground(task: Promise<unknown> | (() => Promise<unknown>)): Promise<unknown> {
  const p = Promise.resolve()
    .then(() => (typeof task === 'function' ? task() : task))
    .catch((e) => console.warn('[bg]', (e as Error)?.message ?? e))
    .finally(() => {
      pending.delete(p);
    });
  pending.add(p);
  return p;
}

export async function drainBackgroundTasks(): Promise<void> {
  while (pending.size > 0) {
    await Promise.allSettled([...pending]);
  }
}
