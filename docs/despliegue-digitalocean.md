# Despliegue en DigitalOcean App Platform (Misión 7.5)

**Revisión 28/12/2026:** `doctl apps spec validate .do/app.yaml --schema-only` pasó localmente y desde Desktop Commander. El primer intento de consulta de la cuenta en la sesión quedó bloqueado por DNS; al reintentar desde el equipo con Commander, DigitalOcean respondió `401 Unauthorized` en el contexto `default`. Se necesita un contexto válido de la cuenta destinada a Gastronexo, sin utilizar las credenciales de otros proyectos. No se confirmó la existencia de la app, cluster ni Space; no se crearon recursos ni se desplegó. Ver [plan de salida y piloto](plan-salida-piloto.md) para las puertas de publicación y alta del cliente.

La especificación de la app está en [`.do/app.yaml`](../.do/app.yaml). Arma una sola app con:

| Componente | Tipo | Qué hace |
| --- | --- | --- |
| `web` | Static site (`frontend/`) | Consola y tienda pública en `/`. `catchall_document: index.html` hace que `/tienda/<slug>` y cualquier ruta funcionen al abrirlas directo. |
| `api` | Service (`backend/`) | API en `/api` (con `preserve_path_prefix`), Node 22, puerto 8080, health check `/health`. También despacha los avisos de pedidos. |
| `migrate` | Job `PRE_DEPLOY` | Corre `npm run db:migrate:prod` antes de cada despliegue. Si una migración falla, el despliegue se corta y queda la versión anterior. |
| `db` | PostgreSQL 16 administrado | Base de datos. La app recibe `${db.DATABASE_URL}` y `${db.CA_CERT}`. |

La consola, la tienda y la API comparten dominio, así que no hace falta configurar CORS ni la URL de la API en el frontend.

## Antes de empezar

1. **Rama.** La spec despliega `main` con `deploy_on_push: true`. El PR #3 ya está integrado y su CI en `main` es verde. Antes de desplegar, verificar también que los ajustes del [preflight 9.9](mision-9.9-preflight.md) estén integrados y aprobados. No crear la app desde una rama de QA.
2. **Acceso a GitHub.** En DigitalOcean → Apps → *Create App* → GitHub, autorizar el repo `SebaG97/gastronexo-mvp` (o `doctl apps create` lo pide la primera vez).
3. **Región.** La spec usa `nyc`. La base tiene que estar en la misma región (`nyc1`/`nyc3`) para usar la red privada.

## Paso 1. Base de datos

1. **Databases → Create → PostgreSQL 16**, misma región, nombre del cluster **`gastronexo-db`**. Si usás otro nombre, cambiá `cluster_name` en la spec.
2. La spec declara la base `gastronexo` y el usuario `gastronexo`. Verificar en el clúster de la cuenta que ambos existan y que el usuario tenga permisos sobre el esquema para migraciones y runtime; si no, crearlos antes de vincular la app. No se verificó la creación automática en una cuenta real.
3. **Conexiones:** cada instancia de la API usa hasta `DB_POOL_MAX + 1` conexiones (la extra es la de `/ready`). La spec pone `DB_POOL_MAX=8`. Revisá el límite de conexiones del plan del cluster, y si es chico, bajalo o usá un connection pool del cluster.

## Paso 2. Secretos

Generá el secreto de sesión (en la terminal):

```bash
openssl rand -base64 48
```

| Variable | Dónde | Obligatoria |
| --- | --- | --- |
| `JWT_SECRET` | App-level (la usan la API y el job) | **Sí.** Con `NODE_ENV=production` la API no arranca con un valor de ejemplo. |
| `TELEGRAM_BOT_TOKEN` | Componente `api` | No. Sin valor, Telegram figura como "no configurado". Cómo crear el bot: `docs/mision-7.4-avisos-telegram-email.md`. |
| `RESEND_API_KEY` y `EMAIL_FROM` | Componente `api` | No. Sin valor, el email figura como "no configurado". |
| `S3_ACCESS_KEY_ID` y `S3_SECRET_ACCESS_KEY` | Componente `api` | **Sí** (desde la 8.7). Son las claves del Space de las fotos. Ver abajo. |

Marcalas como **Encrypt** (tipo SECRET). Las variables vacías se ignoran: no impiden el arranque.

### Space para las fotos de productos (misión 8.7)

El disco del contenedor de App Platform se borra en cada despliegue, así que las fotos se guardan en un **Space** (almacenamiento de archivos de DigitalOcean, compatible con S3):

1. **Spaces Object Storage → Create**, región `nyc3`, con **CDN activado**. Anotá el nombre del Space.
2. **API → Spaces Keys → Generate New Key**. Guardá el *Access Key* y el *Secret*: el secret se muestra una sola vez.
3. En la spec, componente `api`, completá:
   - `S3_BUCKET`: el nombre del Space;
   - `S3_PUBLIC_BASE_URL`: `https://<space>.nyc3.cdn.digitaloceanspaces.com`, el endpoint del CDN;
   - `S3_ACCESS_KEY_ID` y `S3_SECRET_ACCESS_KEY`: como secretos.

Cada foto se sube como pública y con caché larga, así que no hace falta abrir permisos del Space a mano. Con `MEDIA_STORAGE=s3`, si falta alguna de estas variables la API no arranca y el log dice cuál es.

## Paso 3. Crear la app

Con doctl (autenticado en la cuenta correcta: `doctl auth switch --context <tu-contexto>`):

```bash
# SPEC apunta a una copia protegida de la plantilla, completada fuera de Git.
# Validar sin imprimir la spec con secretos. No crear antes de aprobar el precio.
doctl --context gastronexo apps spec validate "$SPEC" >/dev/null
doctl --context gastronexo apps propose --spec "$SPEC" --output json | jq '{app_cost, app_is_static}'
# Solo después de la aprobación explícita del precio y los recursos:
# doctl --context gastronexo apps create --spec "$SPEC"
```

O desde el panel: **Apps → Create App → "Import from App Spec"** y subir `.do/app.yaml`.

Antes de crear/desplegar la app, completar los valores obligatorios de Spaces y JWT en el panel (alcance `RUN_TIME`, tipo SECRET) o en una copia de la spec protegida y externa a Git; no ejecutar `apps create` con la plantilla vacía. Obtener el precio de la propuesta y aprobación previa. No copiar secretos al chat ni imprimirlos. Si se actualizan luego desde **Settings**, el cambio puede disparar un redespliegue.

## Paso 4. Primer despliegue

Orden de App Platform: build de los componentes → job `migrate` (crea las tablas, de la 001 a la 016) → API y web.

- **Logs del job:** `doctl apps logs <app-id> migrate --type run`. Tiene que mostrar `Applied migration 001_…` hasta `016_…`. En los despliegues siguientes no muestra nada si no hay migraciones nuevas.
- **API:** `https://<tu-app>.ondigitalocean.app/api/...` y el health check interno `/health`.

## Paso 5. Crear la primera organización

Entrá a la URL de la app y tocá **Crear cuenta para tu negocio**:

- El **link de tu tienda** es el que aparece en `/tienda/tu-negocio`. Solo admite minúsculas, números y guiones.
- El registro está limitado a 5 por hora por IP.
- **Al equipo no lo registres así:** invitalo desde **Miembros** (misión 9.2). Si no, cada persona crearía su propio negocio.

Después:

1. Entrá a la consola con ese email y cargá depósito, productos (vendibles, visibles en catálogo y con precio) y stock.
2. En **Tienda online**: publicá la tienda, cargá los datos de contacto, el mínimo, las zonas y los pagos.
3. En **Tienda online → Avisos de pedidos nuevos**: conectá Telegram y/o cargá los emails, y tocá **Enviar mensaje de prueba**.
4. Hacé un pedido de prueba desde el link de la tienda en el celular y confirmalo desde Pedidos.

## Paso 6. Dominio propio (opcional)

**Settings → Domains → Add Domain**, y apuntá el DNS como indica el panel. `FRONTEND_ORIGIN` y `PUBLIC_APP_URL` usan `${APP_URL}`, que pasa a ser el dominio principal: no hay que tocar nada más.

## Qué resolvió la Misión 7.5 en el código

- **SSL de la base.** La URL de DigitalOcean trae `?sslmode=require`, y `node-postgres` la trataba como `verify-full` sin la CA, así que la conexión fallaba. Ahora los parámetros `ssl*` se quitan de la URL y el SSL se configura en `db/pool.ts`:
  - con `DATABASE_CA_CERT` (`${db.CA_CERT}`), verifica certificado y host;
  - sin CA, cifra sin verificar;
  - con `sslmode=disable` explícito, sin SSL.
- **IP real del cliente.** App Platform pone la IP del cliente en `do-connecting-ip`. `X-Forwarded-For` trae la del ingress, por lo que todos los clientes compartían el mismo límite de intentos. Con `CLIENT_IP_HEADER=do-connecting-ip` los límites de login, registro, tienda y prueba de avisos usan la IP real.
- **Migraciones sin dependencias de desarrollo:** `npm run build` copia los `.sql` a `dist/`, y `db:migrate:prod` corre con `node`.
- **Node 22** fijado con `engines` en los dos `package.json`.
- **Frontend en el mismo origen:** en producción, sin `VITE_API_URL`, llama a `/api/...`.
- **Variables vacías** (secretos sin cargar, `EMAIL_FROM: ""`) se tratan como no definidas, en lugar de impedir el arranque.

## Verificación local (simulación)

Sin acceso a la cuenta, se simuló el despliegue en local:

- `doctl apps spec validate .do/app.yaml --schema-only`: sin errores. No valida que existan los slugs de tamaño ni el cluster; eso lo valida `doctl apps spec validate` contra la cuenta.
- **Job de migraciones:** `NODE_ENV=production npm run db:migrate:prod` sobre una base **vacía** aplicó de la 001 a la 010 con el JavaScript compilado. La segunda corrida no hizo nada.
- **API** en modo producción en el puerto 8080, con los secretos de avisos vacíos: arrancó, y `/health` y `/ready` respondieron OK.
- **Frontend** compilado sin `VITE_API_URL`: el bundle no contiene `localhost:3000`.
- **Ingress simulado** (`/api` a la API con `do-connecting-ip` y `X-Forwarded-For` fijo del ingress, el resto al sitio estático con fallback a `index.html`), con Playwright:
  - registro de la primera organización por `/api` (201) y HSTS presente;
  - un cliente A queda bloqueado al 11º login fallido, y un cliente B **con el mismo email** desde otra IP entra (200): el límite usa la IP real y no la del ingress;
  - `/tienda/<slug>` abierto directo devuelve 200 y carga el catálogo;
  - un pedido de la tienda devuelve 201;
  - el login por la UI funciona y el pedido aparece en Pedidos;
  - una ruta inexistente devuelve `index.html`;
  - sin errores en la consola del navegador.
- **Opciones de SSL** comprobadas sin conectar: URL de DigitalOcean + CA → verifica con CA; sin CA → cifra sin verificar; local → sin SSL; `sslmode=disable` → sin SSL.
- **Regresión en desarrollo:** `stress:writes` OK y `check:consistency` OK.
- Screenshots en `docs/visual-qa/7.5/`.

**No verificado:** un despliegue real en App Platform (requiere tu cuenta), la conexión TLS real con la CA de un cluster administrado y los nombres de `instance_size_slug` contra la cuenta. El primer `doctl apps spec validate` (sin `--schema-only`) y el primer despliegue lo confirman.

## Operación

- **Zona horaria:** App Platform y la base trabajan en UTC, y eso no hay que cambiarlo. "Hoy" se calcula con `BUSINESS_TIMEZONE` (por defecto, `America/Asuncion`). Solo hay que definirla en el componente `api` si el negocio está en otra zona (misión 9.4).
- **Contraseñas olvidadas** (misión 9.2):
  - **Con email configurado** (`RESEND_API_KEY` y `EMAIL_FROM`): cada persona usa "Olvidé mi contraseña".
  - **Sin email:** el dueño o un administrador genera el link desde **Miembros**.
  - **Si el que se quedó afuera es el dueño:** en el panel, **Console** del componente `api`, correr `npm run auth:password-link:prod -- email@delnegocio.com`. Muestra un link de un solo uso que vence en 1 hora. Antes de mandarlo, confirmá que quien lo pide es el titular de la cuenta.
- **Escala:** `instance_count: 1`. Los avisos ya soportan varias instancias, pero los límites de intentos guardan sus contadores en memoria. Para escalar, primero hay que moverlos a Redis/Valkey.
- **Backups:** los clusters administrados tienen backups diarios automáticos con restauración a un punto en el tiempo. Antes de una migración grande, conviene además un `pg_dump -Fc` manual.
- **Logs:** `doctl apps logs <app-id> api --type run --follow`. Los envíos de avisos fallidos quedan en el log (nivel warn) y en la tabla "Últimos avisos" de la consola.
- **Rollback:** desde el panel, *Deployments → Rollback*. Ojo: no deshace migraciones. Todas las migraciones hasta ahora son aditivas.
