# Misión 9.3 - Nuevo pedido paso a paso

## Objetivo

Que cargar un pedido, por ejemplo mientras se atiende el teléfono, sea rápido y difícil de equivocar, también desde el celular.

## Problemas encontrados

| Problema | Ahora |
| --- | --- |
| **No se podía crear un cliente desde la consola si quedaba vacío algún campo opcional**, ni en Clientes ni en Pedidos. La consola mandaba `null` y la API respondía 400. | La API acepta `null` en los campos opcionales |
| **Editar solo una nota pasaba el pedido a los precios actuales**, porque se reenviaban todos los productos | Se manda solo lo que cambió |
| Se cargaban solo los primeros 100 clientes y 100 productos, y los vendibles se filtraban después de ese tope | Búsqueda en el servidor, con filtro de vendibles |
| El primer cliente de la lista venía elegido | No hay ninguno elegido de entrada |
| No se podían cargar el retiro o envío, la dirección ni el pago | Paso Entrega |
| La fecha se calculaba en UTC: de noche proponía el día siguiente | Usa la fecha del tablero (`BUSINESS_TIMEZONE`). Si el tablero no cargó, la del dispositivo |
| No se podía editar un pedido si su cliente estaba inactivo | El cliente se manda solo si se cambia |

## Cómo queda

1. **Cliente:** se busca por nombre, razón social, documento, email o teléfono. Tocarlo pasa a Productos. Al crear uno nuevo, lo buscado ya queda en el nombre o el teléfono. Si la búsqueda encuentra clientes, la opción de crear aparece debajo, para no duplicarlos.
2. **Productos:** un toque agrega. Si el producto tiene cortes, el siguiente toque agrega una línea con otro corte; si no, suma cantidad. Los botones + y − van de a 1 (unidad, caja, porción), 0,5 (kg, litro) o 100 (g, ml). También se puede escribir la cantidad.
3. **Entrega:** retiro, envío (zona, dirección y referencia) o a coordinar. También la fecha (Hoy, Mañana, Sin fecha u otra), el pago, las notas y la fecha del pedido.
4. **Revisar:** resumen completo, con "Cambiar" en cada sección.

- El total se ve siempre en el botón de abajo, con el envío incluido.
- No se puede avanzar si falta algo; aparece qué falta.
- Al cerrar con datos cargados, pide confirmación.
- Un doble toque en el botón crea un solo pedido.
- Si se corta la conexión al crear, pide revisar el tablero antes de reintentar, porque el pedido pudo haberse guardado.

**Editar** usa la misma pantalla y abre en Revisar. Si no cambian los productos, se conservan sus precios. Si cambian, **todo el pedido pasa a los precios actuales**, y la pantalla lo avisa.

## API

Son cambios compatibles y **no hay migración**: las columnas existen desde la 7.2.

- **`POST /api/orders` y `PATCH /api/orders/:id`** aceptan dos campos opcionales:
  - `fulfillment`: `{ type: 'pickup' }`, `{ type: 'delivery', deliveryZoneId?, address, reference? }` o `null` (a coordinar);
  - `paymentMethod`: `cash`, `transfer`, `card_on_delivery` o `null`.
- **Costo de envío:** lo calcula siempre el servidor según la zona, que tiene que ser del negocio y estar activa. Si el pedido ya tenía esa zona, se conserva el costo acordado, aunque la zona haya cambiado de precio o esté inactiva. Sin zona, el envío no tiene costo.
- **Total:** es siempre productos + envío, también cuando cambian los dos a la vez.
- **Pago:** si deja de ser en efectivo, se borra "paga con".
- **`GET /api/products?sellable=true`:** devuelve solo los vendibles.
- **`GET /api/customers?q=`:** también busca por teléfono y compara solo los dígitos, sin el 0 ni el 595 iniciales. "0981 123" encuentra "+595 981-123456". Se necesitan al menos 3 dígitos después de quitar el prefijo.

## Código

- `OrderFormModal.tsx`: los pasos, la revisión y el guardado.
- `OrderCustomerStep.tsx`, `OrderProductsStep.tsx` y `OrderDeliveryStep.tsx`: los tres primeros pasos.
- `order-draft.ts`: reglas del pedido en curso y búsqueda en el servidor, que ignora las respuestas que llegan tarde.
- `OrdersView.tsx` pasó de 812 a 435 líneas. Se quitó el CSS del formulario anterior.

## Verificación

- **108 de 108**, en una base descartable con más de 120 clientes y productos por negocio:
  - **API:** permisos entre negocios, zonas inactivas, costos acordados, totales y búsqueda por teléfono;
  - **Navegador (Playwright), en 1440 y 390 px:** los flujos completos de crear y editar, corte de conexión, doble toque, falta de stock al editar un pedido confirmado y alta de clientes en las dos pantallas;
  - sin scroll horizontal ni errores inesperados en la consola.
- **El error de alta de clientes** se confirmó en la API antes de corregirlo, sin crear datos.
- **Base de desarrollo:** `stress:writes` y `check:consistency` OK, y ningún pedido con un total distinto de productos + envío.
- **Capturas** en `docs/visual-qa/9.3/`.

**No verificado:** un celular físico y las regresiones por navegador de la 8.4, la 8.5 y la 9.1, que quedan para antes del despliegue. Las pruebas no simularon el cambio de día a la noche.

## Pendientes

- La API de la consola no detecta pedidos repetidos. La pantalla frena el doble toque y avisa si se corta la conexión, pero reintentar a ciegas puede duplicar el pedido. La tienda ya lo resuelve con una clave de idempotencia.
- En los pedidos de la consola no se puede cargar "paga con".
- La búsqueda distingue tildes: "jose" no encuentra "José".

Sigue la **9.4:** comanda imprimible para la cocina.
