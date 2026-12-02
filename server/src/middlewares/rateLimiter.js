import rateLimit from 'express-rate-limit';
import { buildErrorPayload } from './errorHandler.js';

const FIFTEEN_MINUTES_MS = 15 * 60 * 1000;

export const registerLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES_MS,
  // 10 peticiones por IP cada 15 minutos. Cuentan TODAS, también las rechazadas:
  // si solo contaran las exitosas, bastaría cortar la conexión antes de la
  // respuesta para que el intento no se descontara (y el bcrypt sí se ejecutara).
  limit: 10,
  // Las IPv6 se agrupan por subred /56 (comportamiento por defecto de la v8):
  // un atacante con un rango IPv6 no obtiene un contador nuevo por cada dirección.
  standardHeaders: 'draft-7', // Cabecera RateLimit con el cupo restante
  legacyHeaders: false,       // Sin las antiguas cabeceras X-RateLimit-*
  handler: (req, res) => {
    res.status(429).json(
      buildErrorPayload(req, 429, 'TOO_MANY_REQUESTS', 'Demasiados intentos. Espere unos minutos e intente de nuevo.')
    );
  }
});