# Gastronexo MVP

Consola operativa para negocios gastronómicos y de alimentos, con tienda online propia.

Incluye productos con categorías y tipos de corte, proveedores y compras, stock por
depósito con movimientos inmutables y reservas, producción con recetas, pedidos
(desde la consola o la tienda pública, con un único motor de precios en el backend),
ventas, y avisos de pedidos nuevos en la consola, por Telegram y por email.

## Inicio rápido (local)

Requisitos: **Node.js 22 LTS**, **npm** y **Docker Desktop** abierto.

```bash
npm run setup   # una vez: PostgreSQL en Docker, .env, dependencias y migraciones
npm run dev     # API (http://localhost:3000) + consola (http://localhost:5173). Ctrl+C cierra todo
npm run demo    # opcional, con dev corriendo: cuenta demo con tienda, productos, stock y un pedido
```

- `setup` se puede repetir: no pisa `.env` existentes ni duplica nada. Crea `backend/.env` con la base del `docker-compose.yml` y un `JWT_SECRET` aleatorio.
- Cuenta demo: `demo@gastronexo.test` / `demo-gastronexo-123`. Tienda: `http://localhost:5173/tienda/mercado-demo`.
- `npm run vista-previa` (con dev corriendo y la carpeta `material-cliente/`): tienda de vista previa del cliente con sus fotos y su logo, con precios de ejemplo. Ver `docs/mision-8.9-vista-previa-cliente.md`.
- Para tu propio negocio, en la pantalla de ingreso elegí **Crear cuenta para tu negocio**.
- `npm run qa` (con Docker abierto): pruebas de punta a punta, en bases descartables. No usa tus datos. Ver [`qa/README.md`](qa/README.md).
- Otros comandos desde la raíz: `npm run build` (backend y frontend) y `npm run db:migrate`.

La documentación de diseño, alcance y de cada misión está en `docs/`.

Estado y próximos pasos: [misión 9.8 — estabilización](docs/mision-9.8-estabilizacion.md), [misión 9.9 — preflight de producción](docs/mision-9.9-preflight.md) y [plan de salida a producción y piloto](docs/plan-salida-piloto.md). `npm run qa:checkout` permite ejecutar las pruebas unitarias de reintentos de compra sin Docker.

## Desarrollo local paso a paso (sin los scripts)

1. `docker compose up -d` (PostgreSQL 16 en el puerto 5432).
2. `cp backend/.env.example backend/.env` y `cp frontend/.env.example frontend/.env`. El `DATABASE_URL` del ejemplo ya coincide con Docker. Cambiá `JWT_SECRET`.
3. `cd backend && npm install && npm run db:migrate && npm run dev`
4. En otra terminal: `cd frontend && npm install && npm run dev`

### Despliegue en producción (Misión 7.5)

La app se despliega en DigitalOcean App Platform con [`.do/app.yaml`](.do/app.yaml): consola y tienda en `/`, API en `/api`, migraciones como job previo al despliegue y PostgreSQL administrado. Guía paso a paso: [`docs/despliegue-digitalocean.md`](docs/despliegue-digitalocean.md).

### Tienda pública (Misión 7.2)

La tienda de cada organización vive en `http://localhost:5173/tienda/<slug>` y se publica desde **Tienda online** en la consola. Los pedidos entran a **Pedidos** como `new` con canal Tienda. Detalle en [`docs/mision-7.2-tienda-publica.md`](docs/mision-7.2-tienda-publica.md).

Para cargar datos de ejemplo en tu organización (API local levantada):

```bash
cd backend
SEED_EMAIL=tu@correo.com SEED_PASSWORD=tu-clave node scripts/seed-storefront-demo.mjs
```

### Variables de entorno

Backend (`backend/.env`):

- `NODE_ENV`
- `PORT`
- `DATABASE_URL`
- `JWT_SECRET`
- `JWT_EXPIRES_IN` (ejemplo: `8h`)
- `FRONTEND_ORIGIN`
- `STOREFRONT_ORIGIN` (opcional: solo si la tienda se sirve desde otro dominio)
- Opcionales, avisos de pedidos (Misión 7.4): `TELEGRAM_BOT_TOKEN`, `RESEND_API_KEY` + `EMAIL_FROM`, `PUBLIC_APP_URL`. Cómo crear el bot y configurar el email: [`docs/mision-7.4-avisos-telegram-email.md`](docs/mision-7.4-avisos-telegram-email.md).
- Opcionales, producción (Misión 7.5): `DATABASE_CA_CERT` (CA de la base administrada, verifica TLS) y `CLIENT_IP_HEADER` (header con la IP real del cliente detrás del proxy; en App Platform `do-connecting-ip`).
- Opcionales, seguridad (Misión 7.1): `AUTH_LOGIN_MAX_ATTEMPTS`, `AUTH_LOGIN_WINDOW_MINUTES`, `AUTH_REGISTER_MAX_PER_HOUR` y `TRUST_PROXY` (obligatorio detrás de un proxy para que los límites vean la IP real). En `NODE_ENV=production` la API no arranca con un `JWT_SECRET` de ejemplo.
- Opcionales, pool y protecciones de PostgreSQL (defaults en `backend/.env.example`): `DB_POOL_MAX`, `DB_POOL_CONNECTION_TIMEOUT_MS`, `DB_POOL_IDLE_TIMEOUT_MS`, `DB_STATEMENT_TIMEOUT_MS`, `DB_LOCK_TIMEOUT_MS`, `DB_IDLE_IN_TRANSACTION_TIMEOUT_MS`, `DB_READY_TIMEOUT_MS`

Frontend (`frontend/.env`):

- `VITE_API_URL` (desarrollo local: `http://localhost:3000`)

### Verificar `health` y `ready` localmente

Con la API levantada en `http://localhost:3000`:

```bash
curl -i http://localhost:3000/health
curl -i http://localhost:3000/ready
```

Esperado con PostgreSQL activo:

- `/health` => `200` con `{"status":"ok"}`
- `/ready` => `200` con `{"status":"ready"}`

`/health` no consulta la base. `/ready` usa una conexión propia con timeout corto (`DB_READY_TIMEOUT_MS`): responde `200` o `503` aunque el pool de la API esté agotado.

### Pruebas de carga y consistencia

Desde `backend/`, contra la API y la base **locales**. Los scripts crean siempre una organización de prueba nueva y no tocan datos existentes. Se niegan a correr contra un host no local salvo con `STRESS_ALLOW_REMOTE=1`.

```bash
npm run stress:writes       # N=10, 20 y 30 escenarios paralelos x 3 rondas, con /health y /ready polleados (timeout 2 s)
npm run stress:exhaustion   # levanta su propia API con DB_POOL_MAX=2 en el puerto 3199 y dispara 30 escenarios
npm run check:consistency   # invariantes de stock y numeración sobre toda la base (solo lectura)
```

- `stress:writes` usa `API_URL` (default `http://127.0.0.1:3000`), `STRESS_LEVELS`, `STRESS_ROUNDS` y `STRESS_REQUEST_TIMEOUT_MS`. Termina con código ≠ 0 si hubo requests colgadas, respuestas 5xx, `/ready` o `/health` sin respuesta o consistencia en rojo. También cuenta los *deadlocks* del log del contenedor `gastronexo-postgres`.
- `stress:exhaustion` no necesita la API levantada: la arranca con `tsx` usando `backend/.env`.

### Probar login y sesión local

1. Registrar cuenta + organización:

	```bash
	curl -i -X POST http://localhost:3000/api/auth/register \
	  -H "Content-Type: application/json" \
	  -d '{
	    "fullName": "Operaciones Demo",
	    "email": "ops-demo@negocio.com",
	    "password": "Segura12345!",
	    "organizationName": "Negocio Demo",
	    "organizationSlug": "negocio-demo"
	  }'
	```

2. Iniciar sesión desde la UI (`http://localhost:5173`) con ese email/contraseña.
3. Recargar navegador y verificar que la sesión se restaura.
4. Cerrar sesión desde el ícono de logout y verificar vuelta a pantalla de login.
5. Validar `/api/auth/me` con token inválido:

	```bash
	curl -i http://localhost:3000/api/auth/me -H "Authorization: Bearer token-invalido"
	```

Esperado: `401` con mensaje genérico de sesión inválida/expirada.

### Probar Misión 1.3 (multi-organización y miembros)

1. Registrar usuario A (owner de organización A):

	```bash
	curl -i -X POST http://localhost:3000/api/auth/register \
	  -H "Content-Type: application/json" \
	  -d '{
	    "fullName": "Owner A",
	    "email": "owner-a@example.com",
	    "password": "Segura12345!",
	    "organizationName": "Org A",
	    "organizationSlug": "org-a"
	  }'
	```

2. Registrar usuario B (owner de organización B):

	```bash
	curl -i -X POST http://localhost:3000/api/auth/register \
	  -H "Content-Type: application/json" \
	  -d '{
	    "fullName": "User B",
	    "email": "user-b@example.com",
	    "password": "Segura12345!",
	    "organizationName": "Org B",
	    "organizationSlug": "org-b"
	  }'
	```

3. Login como A y guardar token:

	```bash
	TOKEN_A=$(curl -s -X POST http://localhost:3000/api/auth/login \
	  -H "Content-Type: application/json" \
	  -d '{"email":"owner-a@example.com","password":"Segura12345!"}' | jq -r '.token')
	```

4. Invitar a B a la organización A como `viewer` y aceptar con la contraseña de B (Misión 9.2):

	```bash
	INVITE=$(curl -s -X POST http://localhost:3000/api/organization/invitations \
	  -H "Authorization: Bearer $TOKEN_A" \
	  -H "Content-Type: application/json" \
	  -d '{"email":"user-b@example.com","role":"viewer"}' | jq -r '.url | split("#")[1]')

	curl -i -X POST http://localhost:3000/api/auth/invitations/accept \
	  -H "Content-Type: application/json" \
	  -d "{\"token\":\"$INVITE\",\"password\":\"Segura12345!\"}"
	```

5. Login como B (organización B activa) y obtener organizaciones:

	```bash
	TOKEN_B=$(curl -s -X POST http://localhost:3000/api/auth/login \
	  -H "Content-Type: application/json" \
	  -d '{"email":"user-b@example.com","password":"Segura12345!"}' | jq -r '.token')

	curl -i http://localhost:3000/api/auth/organizations \
	  -H "Authorization: Bearer $TOKEN_B"
	```

6. Cambiar organización activa de B a A:

	```bash
	ORG_A_ID=$(curl -s http://localhost:3000/api/auth/organizations \
	  -H "Authorization: Bearer $TOKEN_B" | jq -r '.organizations[] | select(.slug=="org-a") | .id')

	TOKEN_B_A=$(curl -s -X POST http://localhost:3000/api/auth/switch-organization \
	  -H "Authorization: Bearer $TOKEN_B" \
	  -H "Content-Type: application/json" \
	  -d "{\"organizationId\":\"$ORG_A_ID\"}" | jq -r '.token')
	```

7. Verificar aislamiento por organización:

	```bash
	curl -i http://localhost:3000/api/products \
	  -H "Authorization: Bearer $TOKEN_B_A"
	```

	- Con token de A activa, B solo debe ver productos de A.
	- Si B es `viewer`, `POST /api/products` debe responder `403`.

8. Verificar reglas de miembros:

	- Un `admin` no puede promover/degradar otro `admin` (`403`).
	- No se puede revocar ni degradar al último `owner` (`409`).
	- Un `owner` no puede revocar su propia membresía por estos endpoints.

### Probar Misión 2.1 (CRUD operativo de productos)

Con token de un rol con escritura (`owner|admin|operator`):

1. Crear producto:

	```bash
	curl -i -X POST http://localhost:3000/api/products \
	  -H "Authorization: Bearer $TOKEN_A" \
	  -H "Content-Type: application/json" \
	  -d '{
	    "name": "Harina 000",
	    "sku": "HAR-000",
	    "unit": "kg",
	    "cost": 12000
	  }'
	```

2. Listar con filtros y paginación:

	```bash
	curl -i "http://localhost:3000/api/products?status=all&page=1&pageSize=10&q=har" \
	  -H "Authorization: Bearer $TOKEN_A"
	```

3. Obtener ID y consultar detalle:

	```bash
	PRODUCT_ID=$(curl -s "http://localhost:3000/api/products?status=all&page=1&pageSize=10&q=HAR-000" \
	  -H "Authorization: Bearer $TOKEN_A" | jq -r '.products[0].id')

	curl -i "http://localhost:3000/api/products/$PRODUCT_ID" \
	  -H "Authorization: Bearer $TOKEN_A"
	```

4. Editar producto:

	```bash
	curl -i -X PATCH "http://localhost:3000/api/products/$PRODUCT_ID" \
	  -H "Authorization: Bearer $TOKEN_A" \
	  -H "Content-Type: application/json" \
	  -d '{
	    "name": "Harina 000 Premium",
	    "cost": 13000
	  }'
	```

5. Inactivar producto:

	```bash
	curl -i -X PATCH "http://localhost:3000/api/products/$PRODUCT_ID/status" \
	  -H "Authorization: Bearer $TOKEN_A" \
	  -H "Content-Type: application/json" \
	  -d '{"isActive": false}'
	```

6. Validar bloqueo de escritura para `viewer`:

	```bash
	curl -i -X POST http://localhost:3000/api/products \
	  -H "Authorization: Bearer $TOKEN_B_A" \
	  -H "Content-Type: application/json" \
	  -d '{"name":"No permitido","unit":"unit","cost":1000}'
	```

	Esperado: `403`.

7. Validar SKU duplicado en misma organización:

	```bash
	curl -i -X POST http://localhost:3000/api/products \
	  -H "Authorization: Bearer $TOKEN_A" \
	  -H "Content-Type: application/json" \
	  -d '{"name":"Harina Duplicada","sku":"HAR-000","unit":"kg","cost":12000}'
	```

	Esperado: `409`.

8. Validar aislamiento entre organizaciones (404 en detalle ajeno):

	```bash
	# TOKEN_B pertenece a organización B (no A)
	curl -i "http://localhost:3000/api/products/$PRODUCT_ID" \
	  -H "Authorization: Bearer $TOKEN_B"
	```

	Esperado: `404` genérico.

9. Verificación UI:

	- En sección Productos, acción primaria "Nuevo producto" abre formulario para `owner|admin|operator`.
	- Para `viewer`, acción primaria visible pero deshabilitada con motivo de permisos.
	- Tabla permite editar y activar/inactivar solo para roles con escritura.

### Probar Misión 2.2 (categorías y unidades)

Con token de un rol con escritura (`owner|admin|operator`):

1. Crear categoría:

	```bash
	curl -i -X POST http://localhost:3000/api/product-categories \
	  -H "Authorization: Bearer $TOKEN_A" \
	  -H "Content-Type: application/json" \
	  -d '{"name":"Secos"}'
	```

2. Listar categorías activas:

	```bash
	curl -i "http://localhost:3000/api/product-categories?status=active" \
	  -H "Authorization: Bearer $TOKEN_A"
	```

3. Crear producto con categoría y unidad válida:

	```bash
	CATEGORY_ID=$(curl -s "http://localhost:3000/api/product-categories?status=active" \
	  -H "Authorization: Bearer $TOKEN_A" | jq -r '.categories[0].id')

	curl -i -X POST http://localhost:3000/api/products \
	  -H "Authorization: Bearer $TOKEN_A" \
	  -H "Content-Type: application/json" \
	  -d "{\"name\":\"Queso rallado\",\"unit\":\"kg\",\"cost\":25000,\"categoryId\":\"$CATEGORY_ID\"}"
	```

4. Verificar rechazo de unidad inválida (`400`):

	```bash
	curl -i -X POST http://localhost:3000/api/products \
	  -H "Authorization: Bearer $TOKEN_A" \
	  -H "Content-Type: application/json" \
	  -d '{"name":"Unidad inválida","unit":"lb","cost":1000}'
	```

5. Verificar rechazo de categoría de otra organización (`404` genérico):

	```bash
	OTHER_CATEGORY_ID=$(curl -s "http://localhost:3000/api/product-categories?status=active" \
	  -H "Authorization: Bearer $TOKEN_B" | jq -r '.categories[0].id')

	curl -i -X POST http://localhost:3000/api/products \
	  -H "Authorization: Bearer $TOKEN_A" \
	  -H "Content-Type: application/json" \
	  -d "{\"name\":\"Cruce inválido\",\"unit\":\"unit\",\"cost\":1000,\"categoryId\":\"$OTHER_CATEGORY_ID\"}"
	```

6. Intentar inactivar categoría con productos activos (`409`):

	```bash
	curl -i -X PATCH "http://localhost:3000/api/product-categories/$CATEGORY_ID/status" \
	  -H "Authorization: Bearer $TOKEN_A" \
	  -H "Content-Type: application/json" \
	  -d '{"isActive":false}'
	```

7. Inactivar categoría sin productos activos (éxito):

	```bash
	# Reasignar o inactivar primero productos activos de la categoría
	curl -i -X PATCH "http://localhost:3000/api/product-categories/$CATEGORY_ID/status" \
	  -H "Authorization: Bearer $TOKEN_A" \
	  -H "Content-Type: application/json" \
	  -d '{"isActive":false}'
	```

8. Verificar permisos de `viewer`:

	```bash
	curl -i "http://localhost:3000/api/product-categories?status=all" \
	  -H "Authorization: Bearer $TOKEN_B_A"

	curl -i -X POST http://localhost:3000/api/product-categories \
	  -H "Authorization: Bearer $TOKEN_B_A" \
	  -H "Content-Type: application/json" \
	  -d '{"name":"No permitido"}'
	```

Unidades permitidas por API: `unit`, `kg`, `g`, `l`, `ml`, `box`, `portion`.

### Probar Misión 3.1 (tipos de producto, depósitos e inventario base)

1. Ejecutar migraciones y builds solicitados:

	```bash
	cd backend && npm.cmd run db:migrate
	cd backend && npm.cmd run build
	cd frontend && npm.cmd run build
	```

2. Verificar producto existente como `raw_material` (post-migración):

	```bash
	curl -i "http://localhost:3000/api/products?status=all&page=1&pageSize=20" \
	  -H "Authorization: Bearer $TOKEN_A"
	```

	Esperado: cada producto incluye `productType`, y los previos aparecen como `raw_material`.

3. Crear producto `raw_material` y `finished_product`:

	```bash
	curl -i -X POST http://localhost:3000/api/products \
	  -H "Authorization: Bearer $TOKEN_A" \
	  -H "Content-Type: application/json" \
	  -d '{"name":"Tomate fresco","unit":"kg","productType":"raw_material","cost":8000}'

	curl -i -X POST http://localhost:3000/api/products \
	  -H "Authorization: Bearer $TOKEN_A" \
	  -H "Content-Type: application/json" \
	  -d '{"name":"Salsa lista","unit":"portion","productType":"finished_product","cost":12000}'
	```

4. Crear depósitos en dos organizaciones y validar aislamiento:

	```bash
	curl -i -X POST http://localhost:3000/api/warehouses \
	  -H "Authorization: Bearer $TOKEN_A" \
	  -H "Content-Type: application/json" \
	  -d '{"name":"Depósito A"}'

	curl -i -X POST http://localhost:3000/api/warehouses \
	  -H "Authorization: Bearer $TOKEN_B" \
	  -H "Content-Type: application/json" \
	  -d '{"name":"Depósito B"}'
	```

5. Ajustar stock positivo, cero y negativo:

	```bash
	WAREHOUSE_A_ID=$(curl -s "http://localhost:3000/api/warehouses?status=active" \
	  -H "Authorization: Bearer $TOKEN_A" | jq -r '.warehouses[0].id')

	PRODUCT_A_ID=$(curl -s "http://localhost:3000/api/products?status=active&page=1&pageSize=20" \
	  -H "Authorization: Bearer $TOKEN_A" | jq -r '.products[0].id')

	curl -i -X POST http://localhost:3000/api/inventory/adjustments \
	  -H "Authorization: Bearer $TOKEN_A" \
	  -H "Content-Type: application/json" \
	  -d "{\"warehouseId\":\"$WAREHOUSE_A_ID\",\"productId\":\"$PRODUCT_A_ID\",\"newQuantity\":10,\"reason\":\"conteo inicial\"}"

	curl -i -X POST http://localhost:3000/api/inventory/adjustments \
	  -H "Authorization: Bearer $TOKEN_A" \
	  -H "Content-Type: application/json" \
	  -d "{\"warehouseId\":\"$WAREHOUSE_A_ID\",\"productId\":\"$PRODUCT_A_ID\",\"newQuantity\":0,\"reason\":\"ajuste a cero\"}"

	curl -i -X POST http://localhost:3000/api/inventory/adjustments \
	  -H "Authorization: Bearer $TOKEN_A" \
	  -H "Content-Type: application/json" \
	  -d "{\"warehouseId\":\"$WAREHOUSE_A_ID\",\"productId\":\"$PRODUCT_A_ID\",\"newQuantity\":-1,\"reason\":\"inválido\"}"
	```

	Esperado: el tercer request devuelve `400`.

6. Verificar historial y delta:

	```bash
	curl -i "http://localhost:3000/api/inventory/adjustments?warehouseId=$WAREHOUSE_A_ID&page=1&pageSize=20" \
	  -H "Authorization: Bearer $TOKEN_A"
	```

7. Intentar ajustar con depósito/producto de otra organización (`404` genérico):

	```bash
	WAREHOUSE_B_ID=$(curl -s "http://localhost:3000/api/warehouses?status=active" \
	  -H "Authorization: Bearer $TOKEN_B" | jq -r '.warehouses[0].id')

	curl -i -X POST http://localhost:3000/api/inventory/adjustments \
	  -H "Authorization: Bearer $TOKEN_A" \
	  -H "Content-Type: application/json" \
	  -d "{\"warehouseId\":\"$WAREHOUSE_B_ID\",\"productId\":\"$PRODUCT_A_ID\",\"newQuantity\":1,\"reason\":\"cruce inválido\"}"
	```

8. Intentar inactivar depósito con stock positivo (`409`):

	```bash
	curl -i -X PATCH "http://localhost:3000/api/warehouses/$WAREHOUSE_A_ID/status" \
	  -H "Authorization: Bearer $TOKEN_A" \
	  -H "Content-Type: application/json" \
	  -d '{"isActive":false}'
	```

9. Verificar `viewer` en solo lectura:

	```bash
	curl -i "http://localhost:3000/api/inventory?warehouseId=$WAREHOUSE_A_ID&page=1&pageSize=10" \
	  -H "Authorization: Bearer $TOKEN_B_A"

	curl -i -X POST http://localhost:3000/api/inventory/adjustments \
	  -H "Authorization: Bearer $TOKEN_B_A" \
	  -H "Content-Type: application/json" \
	  -d "{\"warehouseId\":\"$WAREHOUSE_A_ID\",\"productId\":\"$PRODUCT_A_ID\",\"newQuantity\":2,\"reason\":\"no permitido\"}"
	```

	Esperado: lectura OK y escritura `403`.

Para simular base no disponible sin apagar la API:

```bash
docker compose stop postgres
curl -i http://localhost:3000/health
curl -i http://localhost:3000/ready
docker compose up -d postgres
```

Esperado con PostgreSQL detenido:

- `/health` => `200`
- `/ready` => `503` con `{"status":"not_ready"}`

### Detener y reiniciar PostgreSQL

### Probar Mision 4.1 (proveedores y compras)

> Estado de validacion local: el codigo compila, pero la prueba real quedo pendiente cuando Docker Desktop/PostgreSQL no estaba disponible en el entorno (`dockerDesktopLinuxEngine` inexistente y `localhost:5432` rechazando conexion).

1. Ejecutar migraciones y builds:

	```bash
	cd backend && npm.cmd run db:migrate
	cd backend && npm.cmd run build
	cd frontend && npm.cmd run build
	```

2. Crear proveedor activo:

	```bash
	curl -i -X POST http://localhost:3000/api/suppliers \
	  -H "Authorization: Bearer $TOKEN_A" \
	  -H "Content-Type: application/json" \
	  -d '{"name":"Proveedor Demo","taxId":"80000000-1","email":"proveedor@example.com"}'
	```

3. Crear o identificar deposito activo y dos materias primas activas.

4. Registrar compra con dos items:

	```bash
	curl -i -X POST http://localhost:3000/api/purchases \
	  -H "Authorization: Bearer $TOKEN_A" \
	  -H "Content-Type: application/json" \
	  -d "{
	    \"supplierId\":\"$SUPPLIER_ID\",
	    \"warehouseId\":\"$WAREHOUSE_A_ID\",
	    \"invoiceNumber\":\"FAC-001\",
	    \"purchaseDate\":\"2026-09-12\",
	    \"paymentMethod\":\"contado\",
	    \"notes\":\"Compra de validacion MVP\",
	    \"items\":[
	      {\"productId\":\"$RAW_PRODUCT_1_ID\",\"quantity\":5,\"unitCost\":12000},
	      {\"productId\":\"$RAW_PRODUCT_2_ID\",\"quantity\":3,\"unitCost\":8000}
	    ]
	  }"
	```

5. Verificar:

	```bash
	curl -i "http://localhost:3000/api/purchases?page=1&pageSize=10" -H "Authorization: Bearer $TOKEN_A"
	curl -i "http://localhost:3000/api/purchases/$PURCHASE_ID" -H "Authorization: Bearer $TOKEN_A"
	curl -i "http://localhost:3000/api/inventory?warehouseId=$WAREHOUSE_A_ID&page=1&pageSize=20" -H "Authorization: Bearer $TOKEN_A"
	curl -i "http://localhost:3000/api/inventory/adjustments?warehouseId=$WAREHOUSE_A_ID&page=1&pageSize=20" -H "Authorization: Bearer $TOKEN_A"
	```

	Esperado:

	- La compra aparece en historial y detalle.
	- El stock del deposito aumenta por cada materia prima.
	- Los movimientos de inventario incluyen `sourceType: "purchase"` y `purchaseOrderId`.
	- El costo de cada materia prima queda recalculado por promedio ponderado.

6. Validar reglas negativas:

	```bash
	curl -i -X PATCH "http://localhost:3000/api/suppliers/$SUPPLIER_ID/status" \
	  -H "Authorization: Bearer $TOKEN_A" \
	  -H "Content-Type: application/json" \
	  -d '{"isActive":false}'

	curl -i -X POST http://localhost:3000/api/purchases \
	  -H "Authorization: Bearer $TOKEN_A" \
	  -H "Content-Type: application/json" \
	  -d "{\"supplierId\":\"$SUPPLIER_ID\",\"warehouseId\":\"$WAREHOUSE_A_ID\",\"invoiceNumber\":\"FAC-BLOCK\",\"purchaseDate\":\"2026-09-12\",\"paymentMethod\":\"contado\",\"items\":[{\"productId\":\"$RAW_PRODUCT_1_ID\",\"quantity\":1,\"unitCost\":1}]}"

	curl -i -X POST http://localhost:3000/api/purchases \
	  -H "Authorization: Bearer $TOKEN_A" \
	  -H "Content-Type: application/json" \
	  -d "{\"supplierId\":\"$ACTIVE_SUPPLIER_ID\",\"warehouseId\":\"$WAREHOUSE_A_ID\",\"invoiceNumber\":\"FAC-FINISHED\",\"purchaseDate\":\"2026-09-12\",\"paymentMethod\":\"contado\",\"items\":[{\"productId\":\"$FINISHED_PRODUCT_ID\",\"quantity\":1,\"unitCost\":1}]}"
	```

	Esperado:

	- Proveedor inactivo: `400`.
	- Producto que no sea materia prima activa: `400`.
	- `viewer` puede leer proveedores/compras, pero `POST/PATCH` responde `403`.

- Detener:

  ```bash
  docker compose down
  ```

- Reiniciar:

  ```bash
  docker compose restart postgres
  ```

### Reiniciar desde cero (eliminar datos locales)

> ⚠️ Este comando elimina **solo** el volumen local de PostgreSQL de Gastronexo y se perderán los datos locales.

```bash
docker compose down
docker volume rm gastronexo-mvp_gastronexo_postgres_data
docker compose up -d
```
