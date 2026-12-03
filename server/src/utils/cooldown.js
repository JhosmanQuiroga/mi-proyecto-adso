export function createCooldown({ windowMs, maxEntries = 10_000 }) {
  if (!Number.isFinite(windowMs) || windowMs <= 0) throw new RangeError('windowMs debe ser mayor que 0.');
  if (!Number.isInteger(maxEntries) || maxEntries < 1) throw new RangeError('maxEntries debe ser un entero >= 1.');

  const lastSeen = new Map(); // Map conserva el orden de inserción: la primera clave es la más antigua

  return {
    /**
     * true: puede continuar y queda registrado. false: ya se usó dentro de la ventana.
     */
    tryAcquire(key) {
      const now = Date.now();
      const previous = lastSeen.get(key);
      if (previous !== undefined && now - previous < windowMs) return false;

      lastSeen.delete(key); // se vuelve a insertar al final
      lastSeen.set(key, now);

      if (lastSeen.size > maxEntries) {
        // Primero purga las entradas ya vencidas antes de expulsar un bloqueo vigente
        for (const [entryKey, timestamp] of lastSeen) {
          if (now - timestamp < windowMs) break;
          lastSeen.delete(entryKey);
        }
        if (lastSeen.size > maxEntries) lastSeen.delete(lastSeen.keys().next().value);
      }
      return true;
    }
  };
}