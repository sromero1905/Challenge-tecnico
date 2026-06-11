# DISEÑO — Generador de IDs Únicos (Snowflake)

Problema elegido: **Capítulo 7, "Design a Unique ID Generator in Distributed Systems"** de *System Design Interview* (Alex Xu).

## Qué hace

Genera IDs de 64 bits, ordenables por tiempo y únicos a nivel global, sin ninguna
coordinación entre nodos en el momento de la generación, siguiendo la estructura
de Snowflake de Twitter:

```
| 1 bit sin usar | 41 bits timestamp (ms desde época propia) | 10 bits worker ID | 12 bits secuencia |
```

Entregado como una **librería pura** (`src/snowflake.ts`) más un **servicio HTTP
mínimo** por encima (`src/server.ts`). La librería contiene toda la lógica y está
completamente cubierta por tests unitarios con un reloj falso; el servicio
demuestra que es usable y agrega generación por lotes, decodificación y endpoints
de salud.

## Decisiones clave y trade-offs

### 1. BigInt en todos lados, IDs expuestos como strings
Este es el problema que las implementaciones en Java/Go no tienen: el `number` de
JavaScript es un double seguro solo hasta 2^53 − 1. Un ID Snowflake de
64 bits pasado por `JSON.parse` como número se **corrompe silenciosamente**. Toda
la aritmética interna usa `BigInt`, y los IDs cruzan cada frontera (valores de
retorno, JSON) como strings decimales. Hay un test que afirma que `Number(id)`
efectivamente corrompe un ID real — el bug del que nos defendemos es demostrable.

### 2. Reloj monótono en lugar de "detectar y lanzar"
El fallo clásico de Snowflake es que el reloj de pared retroceda (correcciones
NTP), lo que puede reemitir timestamps y producir duplicados. La mitigación
estándar es detectar la regresión y lanzar un error. Nosotros vamos un paso más
allá y hacemos la regresión (casi) imposible: `MonotonicClock` ancla `Date.now()`
una sola vez al arrancar y avanza usando `process.hrtime.bigint()`, que es
monótono por contrato.

**Trade-off:** hrtime no recibe correcciones NTP, así que en uptimes largos el
"now" del generador puede desviarse ligeramente del tiempo de pared real. Para
generación de IDs eso es aceptable — los timestamps necesitan ser únicos y
aproximadamente ordenables, no atómicamente precisos — y la desviación se
reinicia al reiniciar el proceso. La verificación de regresión sigue presente
como seguro barato porque el reloj es inyectable.

### 3. Worker ID: env var explícita, fallback derivado de la IP
Dos generadores vivos compartiendo un worker ID *van a* colisionar, así que la
asignación es el verdadero problema de coordinación. Estrategia:

- Env var `WORKER_ID` (validada, 0–1023) — el camino de producción; en Kubernetes
  lo derivarías del ordinal de un StatefulSet.
- Fallback: últimos 10 bits de la IPv4 de la máquina — sin configuración para dev,
  único dentro de una subred /22. El endpoint `/health` reporta qué fuente se usó.

**Deliberadamente no construido:** asignación dinámica de worker-ID vía
Redis/etcd/ZooKeeper. Es la respuesta "correcta" a gran escala, pero arrastra
infraestructura externa a un desafío que penaliza explícitamente la
sobreingeniería. La costura está ahí: `resolveWorkerId` es el único lugar donde
se enchufaría una estrategia de lease.

### 4. Agotamiento de la secuencia: spin-wait
Si un worker genera 4096 IDs dentro de un milisegundo, hace spin-wait hasta el
siguiente milisegundo (bloqueo < 1ms). Llegar a esto requiere sostener >4M
IDs/seg en un solo proceso; un yield asíncrono costaría más de lo que ahorra. Que
Node sea mono-hilo significa que `nextId()` nunca se reentra a mitad de ejecución,
así que no hacen falta locks — la historia de concurrencia es "usar el modelo de
la plataforma", no "agregar mutexes".

### 5. Cero dependencias en runtime
`node:http`, `node:test`, `node:os`, `BigInt`. El servicio son tres rutas; un
framework sería puro peso de dependencias. Solo dev-deps: `typescript`, `tsx`,
`@types/node`.

### 6. Tiempo determinista en los tests
El reloj es una interfaz inyectada, así que los tests congelan y mueven el tiempo
a mano: el rollover de la secuencia, el spin-wait y la regresión del reloj se
testean *exactamente*, no estadísticamente. El `FakeClock` puede auto-avanzar
después de N lecturas para dejar salir al spin-wait — así es como termina el test
del rollover.

## Manejo de errores

- Worker IDs / counts / IDs malformados inválidos → `RangeError`, mapeado a HTTP 400.
- Regresión del reloj → `ClockRegressionError` (fallar rápido; los duplicados son peores que el downtime).
- Overflow del timestamp de 41 bits (~año 2094) → `EpochExhaustedError`.
- Errores inesperados → logueados, HTTP 500 sin filtrar detalles internos.

## Cómo se usó IA

La implementación se construyó haciendo pair-programming con Claude (Anthropic):
yo elegí el problema, el formato de entrega (librería + servicio mínimo) y la
estrategia de worker-ID; la IA redactó código y tests que revisé iterativamente.
Un bug concreto encontrado y
arreglado durante la sesión: la verificación de ejecución directa
(`import.meta.url === argv[1]`) fallaba con rutas relativas y se arregló con
`pathToFileURL`.

## Cómo ejecutar

```bash
npm install
npm test          # typecheck + 22 tests (node:test, sin framework)
npm start         # servidor HTTP en :3000 (env vars PORT / WORKER_ID)
```

```
GET /ids?count=N   → { "ids": ["190957211990794240", ...] }   (1 ≤ N ≤ 4096)
GET /decode/:id    → timestamp (ms + ISO), workerId, sequence
GET /health        → status, workerId + source, uptime, idsServed
```
