# Misión 9.6 - Pendientes de la regresión

Resuelve los tres pendientes de la 9.5 antes de pasar a `main`.

## 1. Tienda: reintento con datos distintos

**Antes:** si se perdía la respuesta de una compra que sí se había guardado, y el cliente cambiaba sus datos (por ejemplo, la dirección) antes de reintentar, recibía el pedido original sin ningún aviso.

**Ahora:** la API guarda la huella de los datos, igual que en la consola (9.4).

| Reintento con la misma clave | Respuesta |
| --- | --- |
| Mismos datos | 200 con el pedido guardado |
| Datos distintos | 409 `order_already_created`, con el número y el token del pedido |
| Solo cambia el total esperado (`expectedTotal`) | 200: no es un dato del pedido |
| Pedido anterior, sin huella | 200, como antes |

La tienda avisa que el pedido ya se había guardado sin los últimos cambios y muestra **Ver el pedido guardado**. Ese botón vacía el carrito y abre la confirmación con los datos reales. No modifica el pedido: si hay que corregirlo, el cliente le avisa al negocio. No hay migración, porque usa la columna de la 016.

## 2. Botones sin función

Se quitaron "Ver reporte" (Dashboard) y "Gestionar accesos" (Miembros), junto con el texto "Próximamente". Ahora, si una pantalla no tiene acción principal, no muestra el botón.

## 3. Pruebas en el repo

Las pruebas de la 9.2 a la 9.6 están en `qa/` y se corren con **`npm run qa`** (ver `qa/README.md`). Usan bases descartables y no usan los datos de desarrollo ni servicios reales. Playwright solo es una dependencia de `qa/`: no se instala con la API ni con la web.

Se usa la **1.55.1** porque las anteriores no verificaban el certificado al descargar navegadores (GHSA-7mvr-c777-76hp).

## Verificación

**`npm run qa`: 5 de 5 pruebas y 349 de 349 controles.**

| Prueba | Resultado |
| --- | --- |
| `accesos-api` | 72 de 72 |
| `accesos-web` | 50 de 50 |
| `nuevo-pedido` | 108 de 108 |
| `comanda-duplicados-fechas` | 75 de 75 |
| `regresion` | 44 de 44 |

- **Primera corrida:** 4 de 5. La regresión marcó los dos `ERR_FAILED` que genera la propia prueba al cortar la conexión. Ahora se aceptan solo durante ese corte. Después se repitió el paquete completo.
- **Tienda:** en 390 y 1440 px, la compra se guarda, se pierde la respuesta, el cliente cambia la dirección y reintenta. Aparece el aviso, no se duplica y la confirmación muestra la dirección guardada.
- **Carga:** `stress:writes` (371 escrituras, 0 deadlocks) y `check:consistency` OK.
- **Vulnerabilidades:** 0 en `qa/`. En la API y la consola, 0 en las dependencias de producción (9.5); no cambiaron desde entonces.

## Pendientes

- **Tienda, otro caso de duplicado:** la clave del intento se pierde al recargar la página, o al volver al catálogo y entrar otra vez a finalizar. Si la primera compra se había guardado sin respuesta, hacerla de nuevo puede duplicarla. Se detectó leyendo el código. Para resolverlo habría que guardar la clave en el navegador junto con el carrito.
- **CI:** `npm run qa` se corre a mano. Para correrlo en GitHub Actions falta preparar el contenedor de PostgreSQL.
- **Necesitan al cliente, a la cocina o las cuentas:** los datos reales, la impresora (si es de 58 mm, hay que agregar el formato) y el despliegue con Telegram y Resend.
