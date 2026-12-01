# Misión 9.2 - Claves y accesos

## Objetivo

Resolver dos problemas antes de publicar:

- **Contraseña olvidada:** solo se podía arreglar a mano en la base.
- **Sumar empleados:** había que tener una cuenta, y para crearla había que registrar otro negocio. Además, `POST /api/organization/members` sumaba cualquier cuenta existente sin que la persona aceptara.

El nuevo pedido paso a paso pasa a ser la 9.3 y la comanda, la 9.4.

## Cómo queda

**Invitaciones (Miembros):**
- El dueño o un administrador escribe el email, elige el rol y recibe un link para copiar o mandar por WhatsApp. Gastronexo no lo envía por email.
- El link se usa una vez y vence a los 7 días.
- **Cuenta nueva:** la persona pone su nombre y contraseña, y entra directo al negocio.
- **Cuenta existente:** confirma con su contraseña actual y suma el negocio.
- Las invitaciones pendientes se pueden cancelar o renovar. Al renovar, el link anterior deja de servir.
- Solo el dueño puede invitar administradores.

**Contraseñas:**

| Caso | Solución | Vence |
| --- | --- | --- |
| La persona la olvidó y hay email configurado | "Olvidé mi contraseña" en el ingreso | 1 hora |
| La persona la olvidó y no hay email | El dueño o administrador toca **Link de contraseña** en Miembros | 24 horas |
| El dueño se quedó afuera y no hay email | `npm run auth:password-link:prod -- email` en el servidor (en desarrollo, sin `:prod`) | 1 hora |
| Quiere cambiarla | Botón de la llave, arriba a la derecha | — |

Restablecer la contraseña cierra todas las sesiones de la cuenta. Cambiarla desde la consola cierra las demás y deja abierta la actual.

## Seguridad

- **Links:** 256 bits al azar; en la base se guarda solo su SHA-256. El token va después del `#` y viaja en el cuerpo del pedido, así que no queda en los logs de URL.
- **Roles:** nadie genera un link de contraseña para sí mismo, para un dueño ni para alguien de su mismo rol.
- **Cuentas con más de un negocio:** un negocio no puede generar su link de contraseña, porque daría acceso a los datos del otro. Se comprueba al generarlo y otra vez al usarlo. Esa persona necesita el email o el comando del servidor.
- **Cambio de rol o baja:** se anulan las invitaciones y los links que generó esa persona, y los links de contraseña que el negocio generó para su cuenta.
- **"Olvidé mi contraseña":** responde lo mismo exista o no la cuenta, sin esperar a la base ni al email. Tope: 10 pedidos por hora por IP y hasta 3 links vigentes o recientes por cuenta en una hora.
- **Intentos:** aceptar una invitación, restablecer y cambiar la contraseña tienen el tope del login, por IP. Sin eso, invitar a un email ajeno permitiría probar su contraseña sin pasar por el límite del login.
- **Sesiones:** el JWT incluye `sv` (`users.session_version`), que sube con cada cambio de contraseña. Se compara con la base en cada pedido autenticado: suma una consulta corta por clave primaria. Los JWT anteriores no traen `sv` y valen como 0, así que el despliegue no cierra las sesiones abiertas.

## API

**Cambio incompatible:** se eliminó `POST /api/organization/members`. La consola era lo único del repo que lo usaba, además del ejemplo del README, que ya está actualizado.

| Endpoint | Acceso |
| --- | --- |
| `GET` y `POST /api/organization/invitations` | Dueño o administrador |
| `DELETE /api/organization/invitations/:id` | Dueño o administrador |
| `POST /api/organization/members/:userId/password-link` | Dueño o administrador |
| `POST /api/auth/invitations/preview` y `/accept` | Con el link |
| `POST /api/auth/password/forgot` | Público |
| `POST /api/auth/password/reset` | Con el link |
| `POST /api/auth/password/change` | Con sesión |

**Migración `015_account_access.sql`:** agrega `users.session_version` y las tablas `organization_invitations` y `password_reset_tokens`. Solo agrega, no modifica datos existentes.

**Configuración:** no hay variables nuevas. Los links usan `PUBLIC_APP_URL` o, si no está, `FRONTEND_ORIGIN`.

**Bloqueos:** organización → usuario → link, en el mismo orden en todas las operaciones.

## Verificación

- **API: 72 de 72**, en una base descartable y con un servidor de email falso:
  - las 15 migraciones desde cero, y una segunda corrida sin cambios;
  - permisos por rol y entre negocios;
  - links vencidos, usados, renovados, cancelados y anulados;
  - 8 usos simultáneos de una invitación: entra uno solo y no hay errores 500;
  - fuerza bruta a través de una invitación: 10 × 401 y después 429;
  - un link generado antes de que la persona se sume a otro negocio deja de servir;
  - cierre de sesiones, topes de email y comando del servidor;
  - ningún token de los links revisados aparece en los logs de la API.
- **Navegador (Playwright): 50 de 50**, en 1440 y 390 px, con la web y la API en el mismo origen. Incluye los flujos completos, sin scroll horizontal ni errores inesperados en la consola.
- **Base de desarrollo:** backup previo `~/gastronexo-backups/pre-mision-9.2-20261201-100540.dump` y migración aplicada. `stress:writes` OK (371 escrituras, 0 deadlocks), `check:consistency` OK y la cuenta demo ingresa.
- **Capturas** en `docs/visual-qa/9.2/`.

**No verificado:**
- el envío real con Resend, que necesita la clave y un dominio verificado;
- el comando en la consola de App Platform;
- las regresiones por navegador de la 8.4, la 8.5 y la 9.1, que no se repitieron.

## Pendientes

- El registro no verifica que el email sea de quien lo escribe. Ya pasaba antes.
- Cerrar sesión borra la cookie, pero el token sigue siendo válido hasta vencer. Cambiar la contraseña sí lo anula.
- Los límites por IP siguen en memoria: con más de una instancia hay que pasarlos a Redis.
