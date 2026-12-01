# Misión 9.5 - Regresión completa antes de publicar

## Objetivo

Comprobar que todo funciona en conjunto antes de pasar a `main` y desplegar.

## Cómo se probó

Un **negocio nuevo con la base vacía**, usando las pantallas y **sin completar los campos opcionales**. Las pruebas anteriores usaban sobre todo cuentas con datos cargados por la API, y por eso no detectaban estos errores.

Las condiciones imitan producción: API en UTC, navegador en inglés con la hora de Paraguay, y web y API en el mismo origen.

## Errores corregidos

| Error | Causa |
| --- | --- |
| **No se podía crear un proveedor** si quedaba vacío algún campo opcional | La consola manda `null` en los campos vacíos y la API respondía 400. Es el mismo error que tenían los clientes (9.3) |
| **No se podía registrar una compra sin notas** | La misma |

Primero se comparó lo que manda cada formulario de alta con lo que acepta la API, y aparecieron estos dos. Después, la regresión los reprodujo por la pantalla **antes de corregirlos** (40 OK y 2 fallas). La comparación no encontró otros casos.

La corrección está en `suppliers.routes.ts` y `purchases.routes.ts`. No hay migración.

## Resultado

| Prueba | Resultado |
| --- | --- |
| **Regresión completa** | **42 de 42** |
| 9.2, API | 72 de 72 |
| 9.2, navegador | 50 de 50 |
| 9.3 | 108 de 108 |
| 9.4 | 72 de 72 |
| **Total** | **344 de 344** |

**La regresión cubre:**
- **Alta del negocio:** cuenta, depósito, corte, categoría, productos, foto, proveedor, zona, tienda y logo.
- **Operación, con sus números:** comprar 40 kg, producir 16 kg (consume 20 kg y cuesta Gs. 3.750 por kg), registrar una merma de 1,5 kg y ajustar el stock.
- **Tienda:** una compra con envío en celular y otra con retiro en escritorio. La página de confirmación sigue funcionando al recargarla, y una tienda que no existe muestra un aviso claro.
- **Pedidos:** aviso automático; de Nuevo a Entregado, con la reserva y el descuento de stock; cancelación con motivo, que libera la reserva; y Ventas.
- **Seguridad:** cookie de sesión HttpOnly, protección CSRF, cierre de sesión y rol de solo lectura, que recibe 403 en 12 tipos de alta.
- **Pantallas:** las 12, en 1440, 1024 y 390 px, con tema claro y oscuro. Cada una tiene un solo `h1`, la sección marcada y ningún scroll horizontal. También se probaron los avisos de validación en español.

**Otras verificaciones:**
- `stress:writes` (371 escrituras, 0 deadlocks) y `check:consistency` OK.
- `npm audit --omit=dev`: 0 vulnerabilidades en la API y en la consola.
- `doctl apps spec validate --schema-only` OK.
- El merge con `main`, **simulado**, no tiene conflictos. No se modificó `main`.

Capturas en `docs/visual-qa/9.5/`. El rectángulo gris es el logo de prueba.

## No verificado

- **Despliegue real:** la base administrada con TLS, las fotos en Spaces, la validación de la app contra la cuenta, y Telegram y Resend. Todo eso necesita las cuentas reales.
- **Dispositivos:** celulares físicos, Safari, Firefox e impresión en papel.
- **Tipo de campos:** la comparación de altas se hizo leyendo el código. Las ediciones no se recorrieron todas por la pantalla.

## Pendientes

Ninguno impide publicar:

- **Tienda:** si se pierde la respuesta de una compra que sí se guardó, y el cliente cambia **solo sus datos** (por ejemplo, la dirección) antes de reintentar, recibe el pedido original sin esos cambios. La confirmación muestra los datos guardados, pero no avisa de la diferencia. Se detectó leyendo el código; la consola ya lo resuelve (9.4).
- **Botones sin función:** "Ver reporte" (Dashboard) y "Gestionar accesos" (Miembros) aparecen desactivados, con el texto "Próximamente". Conviene quitarlos antes de mostrárselo al cliente.
- **Pruebas:** los scripts de la 9.2 a la 9.5 están en una carpeta temporal y **no están en el repo**. Conviene guardarlos y correrlos en CI, para que no se pierdan como la suite E2E de la 6.2.
