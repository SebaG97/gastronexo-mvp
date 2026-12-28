# Misión 9.8 — Estabilización antes del piloto

Fecha de revisión: 28/12/2026. Estado: implementación validada localmente y en GitHub Actions; **pendiente de publicación definitiva y validación en dispositivos físicos**.

## 1. Reintentos de compra en la tienda

La 9.6 ya guarda una huella de la solicitud en la API. Si una compra se guardó, pero el comprador perdió la respuesta, reenviar el mismo identificador devuelve el mismo pedido (200) o un conflicto explícito (409 `order_already_created`) si cambió sus datos.

El problema restante era que `Checkout` generaba una clave nueva al montar la pantalla o al cambiar los artículos. El carrito seguía guardado, pero una recarga o volver al catálogo podía convertir un reintento en un pedido nuevo.

### Implementación

- `frontend/src/storefront/checkout-attempt.ts`: administra una clave pendiente, aislada por slug de tienda, bajo `gastronexo:tienda:<slug>:intento`. No almacena datos personales ni el token del pedido.
- `useCart` administra esa clave durante toda la visita y `Checkout` la pide justo antes de enviar el POST. Nunca se genera una clave diferente solamente por cambiar de pantalla, cantidad, datos o precio.
- Se conserva el intento si la solicitud falla. Si el servidor ya guardó algo distinto, se muestra el mensaje de la 9.6 y se obliga a revisar el pedido guardado antes de iniciar otro; no se modifica el pedido anterior.
- Solo la confirmación del servidor, o la aceptación explícita con «Ver el pedido guardado», vacía el carrito y libera la clave. Se vacía el carrito persistente antes de liberar el intento.
- Si el navegador no permite almacenamiento local, hay una alternativa en memoria que conserva los reintentos mientras la app esté abierta. No se puede garantizar persistencia al recargar sin almacenamiento, ni entre navegadores/dispositivos distintos.
- No se modifica el contrato de la API, los precios, el stock, las migraciones ni los permisos.

## 2. Pruebas agregadas

`npm run qa:checkout` (Node 22) ejecuta pruebas unitarias sin Docker: persistencia tras recrear el gestor, reintentos, aislamiento por tienda, nueva compra tras completar, almacenamiento bloqueado, bloqueo temporal y conservación de la clave si no se puede vaciar el carrito persistente.

La prueba `regresion` agrega los siguientes recorridos de punta a punta. Primero fuerza la pérdida de la respuesta **después de que el servidor guardó el pedido** y verifica el número de filas de PostgreSQL:

1. Cambiar la dirección en el mismo checkout → 409 y recuperación del pedido original.
2. Recargar y reenviar los mismos datos → confirmación del mismo pedido, sin duplicado.
3. Volver al catálogo, cambiar el carrito y reenviar → 409 y recuperación del pedido original.
4. Recargar, cambiar dirección y reenviar → 409 y recuperación del pedido original.
5. Confirmar el pedido recuperado y hacer una segunda compra genuina → se crea un nuevo pedido.

## 3. Integración continua

`.github/workflows/qa.yml` configura un job en Ubuntu con Node 22, dependencias instaladas con `npm ci`, Chromium, las pruebas unitarias y `npm run qa`. Se ejecuta en pull requests, pushes a `main` y `sebag97-mvp-inicial`, o manualmente. Se usa el PostgreSQL local de Docker Compose y bases descartables. No se usa ningún secreto ni servicio real.

Se ajustó el escape del directorio temporal de Vite en `qa/run.mjs`: en Windows se conserva el escape necesario para la shell; en Linux se pasa la ruta sin comillas literales.

## Auditoría de dependencias y segunda corrida

Desde Desktop Commander ya se pudo conectar al motor local de Docker y ejecutar `npm run qa`. La primera corrida aprobó accesos API (72), accesos web (50), nuevo pedido (108) y comanda/duplicados/fechas (91). La regresión marcó 43 OK y 3 FAIL: el límite real de 8 intentos de compra cada 10 minutos por IP se alcanzó al ampliar los escenarios; las tres fallas derivaron del 429 que devolvió la API. Los dos primeros casos de recuperación de compra sí habían pasado.

Se corrigió **solo el entorno de la prueba de regresión**: su API descartable utiliza `CLIENT_IP_HEADER: x-qa-client-ip`, y cada contexto de navegador simula un comprador con una IP distinta del rango de documentación `192.0.2.0/24`, siguiendo la separación por cliente del ingress de producción. No se modificaron ni eliminaron los límites del servidor de producción. La segunda corrida aprobó los cuatro primeros paquetes y todos los escenarios de recuperación, pero la cabecera de IP enviada directamente desde el navegador generó un error CORS al cargar fuentes externas. El ajuste final hace que el proxy de QA traduzca una cookie de ensayo a la cabecera exclusivamente en las solicitudes a la API local. La repetición de `npm run qa -- regresion` aprobó **46/46** controles, sin errores de navegador ni 500 y con la consistencia de inventario y numeración en verde.

En la auditoría de dependencias del 28/12/2026, `npm audit --omit=dev` detectó un aviso moderado de `semver` 7.8.5 (GHSA-rfgr-cjwv-66j6), dependencia indirecta de Fastify y Sharp. `npm update semver --ignore-scripts` actualizó únicamente la referencia de `semver` en el lockfile de backend a 7.8.6; la auditoría posterior del backend dio **0 vulnerabilidades**. Frontend de producción y QA también dieron 0 vulnerabilidades. No cambiaron las versiones directas ni los contratos de API.

## 3.1. Primera ejecución de CI (PR #3)

El 28/12/2026, GitHub Actions instaló las dependencias y aprobó los 7 unitarios, pero no pudo instalar Chromium: `ubuntu-latest` resolvió a Ubuntu 26.04, incompatible con Playwright 1.55.1. Se fijó el runner a `ubuntu-24.04` sin cambiar el navegador ni reducir los controles. La instalación también detectó un aviso crítico de Vite, dependencia de desarrollo (GHSA-p4f5-76q4-ffq7). Se actualizó Vite a 8.3.7, versión corregida dentro de la misma rama, y `npm audit` completo del frontend devolvió 0 vulnerabilidades (incluidas dependencias de desarrollo).

La [segunda ejecución de CI](https://github.com/SebaG97/gastronexo-mvp/actions/runs/52306652736), sobre el commit `d366016`, terminó con éxito: se instalaron todas las dependencias (0 vulnerabilidades en los tres paquetes), Chromium y PostgreSQL; 7/7 unitarios y las cinco suites E2E en una sola ejecución (72/72, 50/50, 108/108, 91/91 y 46/46, total 367/367). Sin errores 500 ni de navegador en los controles finales; stock y numeración consistentes. Se mantiene `main` intacto hasta la integración del PR #3.

## 4. Criterio de cierre

Verificación del 28/12/2026:

| Comando | Resultado |
| --- | --- |
| `npm run qa:checkout` | 7/7 pruebas unitarias correctas |
| `npm run build` | API y consola compilan; aviso de tamaño de los chunks PDF ya cargados bajo demanda |
| `node --check qa/regresion.mjs` y `qa/run.mjs` | Sintaxis correcta |
| `npm run qa` (segunda corrida por Commander) | Accesos API 72/72, accesos web 50/50, nuevo pedido 108/108, comanda 91/91; regresión 45/46 por la cabecera de IP de QA en fuentes externas |
| `npm run qa -- regresion` (tras ajustar solo el proxy de prueba) | 46/46 aprobados, consistencia de stock y numeración OK |
| Total de controles verificados localmente antes de CI | **367/367 E2E + 7/7 unitarios**, en ejecuciones separadas |
| GitHub Actions (run 52306652736) | **367/367 E2E + 7/7 unitarios**, en una sola ejecución completa; 0 vulnerabilidades en la instalación de los tres paquetes |
| `doctl apps spec validate .do/app.yaml --schema-only` | Esquema válido localmente |
| `doctl apps list` / `doctl databases list` | En Commander: 401 Unauthorized del contexto `default`; no se inspeccionaron ni modificaron recursos |

El código validado se prepara en una rama de revisión remota vía GitHub, sin modificar `main` ni la rama local. No se incluirán material original del cliente, archivos de configuración con secretos ni capturas con datos de contacto. No se realizó despliegue.

- [x] Implementar persistencia del intento y pruebas unitarias.
- [x] Agregar casos de regresión para recarga, navegación y segundo pedido.
- [x] Preparar CI.
- [x] Ejecutar todos los E2E con PostgreSQL y verificar consistencia e aislamiento de organizaciones (cuatro suites y regresión final separadas).
- [x] Verificar CI mediante una ejecución real en GitHub Actions (run 52306652736).
- [ ] Confirmar funcionamiento de la comanda PDF en Safari/Firefox/celular físico (diferido hasta contar con esos dispositivos).
- [ ] Publicar los cambios en `main` únicamente después de verificar las pruebas.

Los cambios 9.7 y 9.8 tienen validación local y de CI (367/367 E2E y 7/7 unitarios en una corrida integral). Aún faltan la prueba de descarga en dispositivos físicos y la integración definitiva del PR; mantener `main` sin cambios mientras se revisa la publicación.

Siguiente etapa: [plan de salida a producción y piloto](plan-salida-piloto.md).
