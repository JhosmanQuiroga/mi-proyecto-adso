import { pool } from '../config/db.js';
import { AppError } from '../middlewares/errorHandler.js';

// Código de PostgreSQL para violación de restricción UNIQUE
const PG_UNIQUE_VIOLATION = '23505';

// El correo se guarda siempre en minúsculas (lo exige chk_users_email_lower de la Sesión 06)
const normalizeEmail = (email) => email.trim().toLowerCase();

/**
 * Crea un usuario y devuelve sus datos públicos (incluido el UUID generado por PostgreSQL).
 * SOLO para la ruta de laboratorio de la Sesión 09: su 409 "ya registrado" revela
 * qué correos existen. El registro real usa createUserWithVerificationToken.
 */
async function createUser({ email, passwordHash, role = 'user' }) {
  try {
    const { rows } = await pool.query(
      `INSERT INTO users (email, password_hash, role)
       VALUES ($1, $2, $3)
       RETURNING id, email, role, is_verified, created_at, updated_at`,
      [normalizeEmail(email), passwordHash, role]
    );
    return rows[0];
  } catch (err) {
    if (err.code === PG_UNIQUE_VIOLATION && err.constraint === 'uq_users_email') {
      throw new AppError(409, 'EMAIL_ALREADY_EXISTS', 'El correo ya está registrado.');
    }
    throw err; // Cualquier otro error lo maneja el errorHandler global (500)
  }
}

/**
 * Registro (Sesiones 11 y 12). En UNA transacción decide qué hacer con el correo y
 * devuelve { outcome } para que el servicio sepa qué correo enviar:
 *
 *   CREATED          correo nuevo: usuario pendiente + token.
 *   REFRESHED        cuenta existente SIN verificar: se reemplazan contraseña y token.
 *                    Quien se registra al final decide la contraseña. La ventana de 60 s
 *                    frena la inundación de correos pero NO impide que un atacante
 *                    repita el registro con el correo de otra persona: es un riesgo
 *                    abierto que depende de cómo se verifique la cuenta (Sesión 13).
 *   COOLDOWN         cuenta sin verificar con un token de hace menos de 60 s: no se toca.
 *   ALREADY_VERIFIED cuenta verificada: JAMÁS se modifica desde el registro.
 *   UNAVAILABLE      la cuenta desapareció durante la operación: no se hace nada.
 */
async function registerPendingUser({ email, passwordHash, tokenHash, expiresAt }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const normalized = normalizeEmail(email);

    // ON CONFLICT DO NOTHING: si el correo ya existe no se lanza error 23505,
    // simplemente no se inserta nada y RETURNING devuelve 0 filas.
    // El rol queda en su DEFAULT 'user': ningún dato del cliente decide el rol.
    const inserted = await client.query(
      `INSERT INTO users (email, password_hash)
       VALUES ($1, $2)
       ON CONFLICT (email) DO NOTHING
       RETURNING id`,
      [normalized, passwordHash]
    );

    let outcome = 'CREATED';
    let userId = inserted.rows[0]?.id;

    if (!userId) {
      // FOR UPDATE bloquea la fila hasta el COMMIT/ROLLBACK: dos registros
      // simultáneos del mismo correo se ejecutan uno detrás del otro, no a la vez.
      const { rows } = await client.query(
        'SELECT id, is_verified FROM users WHERE email = $1 FOR UPDATE',
        [normalized]
      );

      if (rows.length === 0) {
        outcome = 'UNAVAILABLE';
      } else if (rows[0].is_verified) {
        outcome = 'ALREADY_VERIFIED';
      } else {
        const recent = await client.query(
          `SELECT 1 FROM verification_tokens
            WHERE user_id = $1 AND created_at > NOW() - make_interval(secs => $2::double precision)
            LIMIT 1`,
          [rows[0].id, REISSUE_COOLDOWN_SECONDS]
        );

        if (recent.rows.length > 0) {
          outcome = 'COOLDOWN';
        } else {
          outcome = 'REFRESHED';
          userId = rows[0].id;
          await client.query('UPDATE users SET password_hash = $2 WHERE id = $1', [userId, passwordHash]);
          await client.query('DELETE FROM verification_tokens WHERE user_id = $1', [userId]);
        }
      }
    }

    if (outcome === 'CREATED' || outcome === 'REFRESHED') {
      await client.query(
        `INSERT INTO verification_tokens (user_id, token_hash, expires_at)
         VALUES ($1, $2, $3)`,
        [userId, tokenHash, expiresAt]
      );
      await client.query('COMMIT');
    } else {
      await client.query('ROLLBACK'); // No hay nada que guardar
    }

    client.release(); // Conexión sana: vuelve al pool
    return { outcome };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {}); // Si algo falla, se deshace TODO
    // release(err) DESCARTA la conexión en lugar de devolverla al pool:
    // si quedó rota, la siguiente petición no la recibirá.
    client.release(err);
    throw err;
  }
}

/**
 * Activa la cuenta y elimina sus tokens de verificación en UNA transacción.
 * Devuelve el usuario activado, o null si no existe o ya estaba verificado.
 *
 * ⚠️ Una transacción necesita UN MISMO cliente: pool.query('BEGIN') no sirve,
 *    porque cada pool.query puede ejecutarse en una conexión distinta del pool.
 */
async function verifyUser(id) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const { rows } = await client.query(
      `UPDATE users
          SET is_verified = TRUE
        WHERE id = $1 AND is_verified = FALSE
        RETURNING id, email, role, is_verified, created_at, updated_at`,
      [id]
    );

    if (rows.length === 0) {
      await client.query('ROLLBACK');
      return null;
    } 

    // Tokens de un solo uso: al activar la cuenta ya no deben servir más
    await client.query('DELETE FROM verification_tokens WHERE user_id = $1', [id]);

    await client.query('COMMIT');
    return rows[0];
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {}); // Si falla algo, se deshace TODO
    throw err;
  } finally {
    client.release(); // Devolver SIEMPRE la conexión al pool (si no, el pool se agota)
  }
}

export const UserRepository = {
  createUser,
  createUserWithVerificationToken,
  findByEmail,
  findById,
  verifyUser
};