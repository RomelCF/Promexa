module.exports = function report(result) {
  const { algorithm: a, http: h, resilience: r, environment: e } = result;
  const reduction = ((1 - a.after.p50Ms / a.before.p50Ms) * 100).toFixed(1);
  const speedup = (a.before.p50Ms / a.after.p50Ms).toFixed(2);
  return `# PC3: análisis de rendimiento

Corrida: ${result.generatedAt}. Resultados completos en [pc3-results.json](pc3-results.json).

## Entorno y método

- ${e.platform}, Node ${e.node}, ${e.cpu}, ${e.logicalCpus} CPU lógicas.
- Datos sintéticos deterministas: ${a.dataset.candidates} candidatos y ${a.dataset.edges} relaciones.
- Microbenchmark: 15 calentamientos y 100 muestras por implementación. Se alterna
  el orden y se incluye la construcción del índice en el tiempo optimizado.
- Se comparan los resultados de ambas implementaciones antes de medir: son iguales.
- Carga HTTP: 20 calentamientos y ${h.samples} solicitudes medidas con concurrencia
  ${h.concurrency}, en un modelo cerrado (cada trabajador espera su respuesta).
- NestJS y FastAPI son procesos reales comunicándose por HTTP en loopback.
  NestJS ejecuta el UsersService y el cliente ML reales, con repositorio en memoria.
  No se usa PostgreSQL ni se incluye autenticación en el endpoint de prueba.
- OpenTelemetry está activo durante la carga HTTP. El benchmark no es una prueba
  de capacidad de producción ni permite extrapolar resultados a una red remota.

## Cuello de botella identificado y optimización aplicada

Antes, para cada candidato, getRecommendedFriends filtraba todas las relaciones
para construir su conjunto de amigos. Con C candidatos y E relaciones, el filtrado
requiere O(C × E) recorridos, además del trabajo de construir conjuntos.

Ahora friendshipIndex recorre las relaciones una vez y construye un Map de
conjuntos solo para los candidatos solicitados. Después se consultan sus vecinos.
El coste pasa a O(E + C + D), donde D es la suma de vecinos de los candidatos.
Se intercambia memoria temporal para el índice por menos recorridos repetidos.

| Cálculo en memoria | p50 (ms) | p95 (ms) |
|---|---:|---:|
| Antes: filtrar por candidato | ${a.before.p50Ms} | ${a.before.p95Ms} |
| Después: índice compartido | ${a.after.p50Ms} | ${a.after.p95Ms} |

La mediana del cálculo se redujo ${reduction}% (${speedup} veces más rápido) en
esta corrida. Esta mejora corresponde al algoritmo aislado; no representa una
reducción equivalente en el tiempo completo del endpoint.

## Resultado HTTP después de optimizar

| Indicador | Resultado |
|---|---:|
| Solicitudes medidas | ${h.samples} |
| Concurrencia | ${h.concurrency} |
| p50 | ${h.p50Ms} ms |
| p95 | ${h.p95Ms} ms |
| Rendimiento observado | ${h.requestsPerSecond} solicitudes/s |
| Errores HTTP o de validación de respuesta | ${h.errors} |

Estas cifras incluyen consultas simuladas, cálculo local, serialización, llamada
HTTP y cálculo FastAPI. No se midió el endpoint completo antes de la optimización;
la comparación antes/después solo corresponde al microbenchmark.

## Resiliencia y evidencia de observabilidad

Al apuntar ML a un puerto sin servidor, el endpoint produjo recomendaciones
locales en ${r.failureMs} ms y abrió el circuito. La solicitud siguiente, con el
circuito abierto, tardó ${r.shortCircuitMs} ms y también devolvió el fallback.
Esta prueba usa conexión rechazada; el timeout real se verifica por separado con
un servidor lento en test/pc3.test.cjs.

El receptor OTLP verificó la cadena servidor NestJS → cliente HTTP → servidor
FastAPI mediante igualdad de traceId y de los IDs padre/hijo. También recibió
métricas de ambos servicios. Los IDs y un log JSON correlacionado están en el JSON
de resultados. No se necesita inferir la propagación solo a partir de los logs.

## Límites y siguientes mediciones

La prueba identifica un coste algorítmico evitable, pero no determina el principal
cuello de botella de producción. La base de datos, los permisos y la red real no
participan en esta medición. Tampoco se midieron consumo de CPU, memoria o cargas
sostenidas; no se afirma que ya estén optimizados.

Hay candidatos adicionales para investigar con mediciones: consultas por usuario
en searchUsers/getFollowers, volumen de relaciones recuperadas desde PostgreSQL,
índices de consultas y latencia del servicio ML. La siguiente prueba debe usar una
base de datos de ensayo, EXPLAIN ANALYZE y carga prolongada sobre rutas autenticadas,
comparando p95, errores y recursos antes de aplicar nuevas optimizaciones.

## Reproducción

Desde apps/api: npm run benchmark:pc3. Si Python no está en PATH, indicar su
ejecutable mediante PC3_PYTHON. El script inicia y cierra sus procesos, y actualiza
este informe y el JSON. Consultar [la guía PC3](../PC3.md) para dependencias,
configuración dinámica y el stack Collector/Jaeger/Prometheus.
`;
};
