# Misión 9.9 — Preparación de infraestructura y preflight de producción

Actualizado: 28/12/2026. Estado: **preflight local aprobado; despliegue real bloqueado por autenticación y aprobación de presupuesto**. No se han creado recursos de pago ni importado datos del cliente.

## 1. Base estable integrada

El [PR #3](https://github.com/SebaG97/gastronexo-mvp/pull/3) fue integrado a `main` en el commit `a1d9d1e76e48406d9b76f69ac418ee9a7739e80f`. La [CI posterior al merge](https://github.com/SebaG97/gastronexo-mvp/actions/runs/52310045407) terminó verde (7 unitarios y 367 controles funcionales en la suite completa). La rama de desarrollo original local y sus capturas no se modificaron en Git.

## 2. Corrección de la plantilla de despliegue

Al revisar `.do/app.yaml` se detectó que el job `migrate` importa `config.ts`, que exige `JWT_EXPIRES_IN`. La variable estaba declarada únicamente en `api`. El archivo `backend/.env` local podía ocultar este fallo. Se reprodujo con un entorno vacío: el job falló por ausencia de dicha variable, aunque la API pasó.

- `JWT_EXPIRES_IN=8h` pasó al bloque compartido, con alcance de ejecución.
- Los secretos de Telegram, Resend y S3 tienen alcance `RUN_TIME`, no de compilación. El JWT ya tenía ese alcance. Los valores reales nunca se guardan en Git.
- Se agregó `npm run qa:deploy` a CI: analiza la spec y comprueba la configuración de los dos componentes desde un directorio temporal vacío, con valores sintéticos exclusivamente. Detecta secretos con valores en la plantilla, alcance incorrecto, variables obligatorias ausentes y configuración básica del ingress.
- La prueba no se conecta a proveedores ni a la base; no verifica la disponibilidad de los recursos ni el certificado TLS real.

### Evidencias locales

| Control | Resultado |
| --- | --- |
| `npm run qa:deploy`, antes de la corrección | 1/2; migración falló por `JWT_EXPIRES_IN` |
| `npm run qa:deploy`, después | 2/2; configuración del job y API válidas sin .env |
| `doctl apps spec validate .do/app.yaml --schema-only` | OK |
| `npm audit --prefix qa` con el parser YAML fijado | 0 vulnerabilidades |
| Compilación del backend y migración JS con `NODE_ENV=production` | 16/16 en una base local descartable; segunda ejecución reaplicó 0 |
| API en modo producción (`/health`, `/ready`) | Ambas 200; ejecución local aislada, almacenamiento local y SSL desactivado solo para ese ensayo |

La base descartable se eliminó; no se modificó la base de desarrollo. Falta validar la spec contra una cuenta real, almacenamiento S3/CDN, CA de PostgreSQL, notificaciones, restauración de respaldo administrado y operación en dispositivos físicos.

## 3. Propuesta de infraestructura a aprobar

Mantener la arquitectura existente, una instancia API (los límites de intentos aún son en memoria), sitio estático, job de migración, PostgreSQL y Spaces. No reutilizar infraestructura de otros proyectos sin autorización. La base de un solo nodo se considera adecuada para una evaluación inicial; no ofrece alta disponibilidad y debe ser evaluada antes de un servicio comercial con SLA.

| Recurso | Plan de referencia | Precio de lista USD/mes |
| --- | --- | ---: |
| App Platform API | 1 vCPU compartida, 1 GiB; spec `apps-s-1vcpu-1gb` | 12 |
| PostgreSQL administrado | 1 GiB, nodo único, 16 | 15 |
| Spaces Standard con CDN | Suscripción base (solo incremental si la cuenta ya dispone de ella) | 5 |
| Sitio estático y job PRE_DEPLOY | Cuota/ejecución según propuesta de cuenta y uso | Por confirmar |
| **Subtotal base** | Sin consumo externo, impuestos ni otros cargos | **32** |

Referencias oficiales consultadas el 28/12/2026: [App Platform](https://docs.digitalocean.com/products/app-platform/details/pricing/), [PostgreSQL](https://docs.digitalocean.com/products/databases/postgresql/details/pricing/), [Spaces](https://docs.digitalocean.com/products/spaces/details/pricing/). No es cotización definitiva: obtener `doctl apps propose --spec ...` (sin mostrar valores secretos) o precio del panel, verificar disponibilidad y pedir aprobación del límite mensual antes de crear.

## 4. Autenticación y orden de trabajo

El contexto `default` de doctl continuó respondiendo 401 en el intento del 28/12/2026. No se usaron otros contextos. Completar autenticación con un contexto exclusivo `gastronexo` o acceso al panel de la cuenta autorizada. No copiar token al chat, al historial ni a este repositorio.

1. Verificar la cuenta y proyecto; listar únicamente los recursos de GastroNexo. Confirmar app, clúster, Space y costos incrementales.
2. Si no existen, aprobar presupuesto y crear recursos con nombres exclusivos. Confirmar región y límites; elegir base y usuario para la aplicación, verificando existencia antes de desplegar.
3. Autorizar acceso solo al repositorio requerido. Configurar JWT aleatorio, URL/CA de DB mediante bindables, bucket y URL pública, y claves Spaces limitadas al bucket. Configurar los secretos directamente en el panel con alcance de ejecución antes del primer despliegue. No imprimirlos.
4. Proponer y validar la spec contra la cuenta. Desplegar el commit de `main` aprobado por CI. Verificar migración, health, readiness, tienda y consola.
5. Validar persistencia de fotos tras redeploy, TLS verificado, notificaciones, aislamiento multiempresa, backup y restauración. Solo después habilitar el piloto con datos aprobados por el propietario.

Ver [plan de salida a producción y piloto](plan-salida-piloto.md) y [guía DigitalOcean](despliegue-digitalocean.md).
