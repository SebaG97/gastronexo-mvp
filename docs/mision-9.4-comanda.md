# Misión 9.4 - Comanda para la cocina, pedidos sin duplicar y fechas

## Objetivo

- Imprimir una comanda para la cocina.
- Que reintentar un pedido después de un corte de conexión no lo duplique (pendiente de la 9.3).
- Corregir las fechas que en producción se iban a ver mal. Se detectó al preparar la comanda.

## Comanda

> **Reemplazado en la 9.7:** la comanda ya no se imprime. Se descarga en PDF (`docs/mision-9.7-comanda-pdf.md`). Esta sección y las referencias a impresoras y papel quedan como historial. Lo demás (pedidos sin duplicar y fechas) sigue vigente.

En el detalle del pedido, el botón **Comanda** abre una vista previa. Cualquier rol puede imprimirla.

- **Papel:** ticket de 80 mm o A4. Cada dispositivo recuerda el último elegido.
- **Incluye:** número, fecha de entrega, retiro o envío con su zona, cliente, notas, y cada producto con su casilla, cantidad y corte. También cuántos renglones tiene, para notar si se cortó el papel, y la hora de impresión.
- **No incluye:** precios, teléfono ni dirección.
- **Las notas van antes que los productos**, para que se vean también en pedidos largos.
- **Datos actuales:** se vuelven a pedir al abrir la ventana. Si el pedido se canceló mientras tanto, avisa y no deja imprimir.
- **80 mm:** un solo ticket continuo. `@page` no admite alto automático, así que se usa el alto medido del contenido.
- **A4:** ningún producto queda cortado entre dos hojas. Cada hoja lleva el número de pedido y "hoja X de Y" en los navegadores compatibles con los márgenes de `@page` (se probó en Chromium).

La comanda se imprime desde el navegador (`window.print()`), sin instalar nada. En la ventana de impresión hay que elegir la impresora y el mismo papel, con escala 100 %.

## Pedidos sin duplicar

La consola manda una clave (`Idempotency-Key`) que no cambia mientras la ventana de Nuevo pedido está abierta.

| Caso | Respuesta de `POST /api/orders` |
| --- | --- |
| Primer intento | 201 |
| Misma clave y mismos datos | 200 con el pedido que ya existe y `replayed: true` |
| Misma clave y **datos distintos** | 409 `order_already_created`, con el número del pedido guardado |
| Intento anterior rechazado | Se puede reintentar: la clave no queda tomada |
| Sin clave (scripts) | Igual que antes |

- **Datos distintos:** devolver el pedido viejo, como hace la tienda, perdería los cambios sin avisar. Por eso se guarda una huella SHA-256 de los datos (`orders.idempotency_hash`, **migración 016**). La migración solo agrega una columna.
- **Clave por usuario:** no se cruza con la de otra persona ni con las de la tienda.
- **Simultáneos:** lo garantiza el índice único de la base. Los repetidos no gastan números de pedido.
- Al cerrar la ventana se actualiza el tablero, para que aparezca el pedido si se había guardado.

## Fechas

**Problema:** node-postgres convierte una columna `DATE` en la medianoche **del servidor**. En App Platform el servidor está en UTC, y esa hora en Paraguay todavía es la noche anterior, así que la fecha se vería **un día antes**. En desarrollo no pasaba, porque la compu usa la hora de Paraguay.

| Dónde | Qué iba a pasar en producción | Ahora |
| --- | --- | --- |
| Detalle del pedido (entrega), Historial, Compras y Dashboard | Fecha de un día antes | La API devuelve `YYYY-MM-DD` y la consola no la convierte |
| Pedidos de la tienda, y los de la API sin fecha | De noche (desde las 21 h), fecha del día siguiente | Fecha del negocio |
| Mermas sin fecha y control de fechas futuras | De noche, "hoy" era el día siguiente | Fecha del negocio |
| Compras (fecha propuesta) | De noche, el día siguiente (también en desarrollo) | Fecha del dispositivo |

- **API:** `db/pool.ts` deja las columnas `DATE` como texto, y `business-date.ts` calcula "hoy" con `BUSINESS_TIMEZONE` (por defecto, `America/Asuncion`).
- **Consola:** `shared/lib/dates.ts` tiene `formatDateOnly` y `localToday`.
- **Integraciones:** las fechas sin hora ahora llegan como `2026-12-02` y no como `2026-12-02T00:00:00.000Z`.

## Verificación

- **9.4: 72 de 72**, en una base descartable y con la **API en UTC**, como en producción:
  - **Migraciones:** las 16 desde cero.
  - **Duplicados:** 8 envíos simultáneos (1 × 201, 7 × 200 y un solo pedido), claves de otra persona y otro negocio, intentos rechazados y datos distintos.
  - **Fechas:** un negocio cuyo día es distinto del de UTC, para pedidos de la consola, de la tienda y el tablero. El navegador, con la hora de Paraguay, en las cuatro pantallas corregidas.
  - **Navegador (Playwright), en 1440 y 390 px:** respuesta perdida después de guardar, reintento con y sin cambios, pedido editado o cancelado con el detalle abierto y papel recordado.
  - **PDF:** tamaño y cantidad de hojas en 80 mm y A4, con pedidos de 2 y 42 renglones. Al imprimir se ve solo la comanda.
- **9.3: 108 de 108**, repetidas después de estos cambios.
- **Base de desarrollo:** backup previo `~/gastronexo-backups/pre-mision-9.4-20261201-104340.dump` y migración 016 aplicada. Con la API en UTC, `stress:writes` (371 escrituras, 0 deadlocks) y `check:consistency` OK.
- **Capturas** en `docs/visual-qa/9.4/`.

**No verificado:**
- la impresión en papel: cada impresora térmica tiene sus márgenes y su corte, así que hay que probar con la de la cocina;
- la impresión desde un celular físico, ni en Safari o Firefox;
- el "hoy" de Mermas y la fecha propuesta en Compras durante la noche: se corrigieron, pero no tienen una prueba propia;
- las regresiones por navegador de la 8.4, la 8.5 y la 9.1.

## Pendientes

- Confirmar la impresora de la cocina. Si es de 58 mm, falta agregar ese formato.
- La comanda se imprime a mano. Para que salga sola al confirmar un pedido haría falta un programa en la compu de la cocina.
- Sigue la **regresión completa**, antes de pasar a `main` y desplegar.
