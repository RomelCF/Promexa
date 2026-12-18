# Proyecto Integrador del curso Construcción de Software II – SW707

**Universidad Nacional de Ingeniería**  
Facultad de Ingeniería Industrial y de Sistemas  
Escuela Profesional de Ingeniería de Software

**Proyecto de tema libre elegido por el equipo**  
Documento oficial para estudiantes

- Semestre académico: ______
- Docente: ______
- Fecha: ______

## 1. Presentación

El presente documento establece las condiciones para el Proyecto Integrador del curso Construcción de Software II (SW707). Cada equipo podrá seleccionar libremente el problema, dominio o producto de software que desarrollará, siempre que la propuesta permita demostrar de manera suficiente las competencias y técnicas de construcción establecidas en el curso.

El proyecto será incremental: la solución presentada en el Examen Parcial constituirá la línea base que deberá ser evolucionada hasta el Examen Final. No se trata de dos proyectos independientes, sino de un único producto de software que deberá mejorar progresivamente en robustez, verificabilidad, concurrencia, resiliencia, distribución, observabilidad, rendimiento, mantenibilidad y capacidad de evolución.

Esta modalidad es consistente con la metodología del sílabo, que establece el desarrollo de un proyecto incremental revisado semanalmente y culminado mediante la evolución de un sistema existente.

## 2. Datos generales

| **Aspecto**        | **Descripción**                                            |
|--------------------|------------------------------------------------------------|
| Curso              | Construcción de Software II – SW707                        |
| Modalidad          | Proyecto integrador de tema libre                          |
| Trabajo            | Grupal                                                     |
| Tamaño recomendado | 2 a 3 estudiantes                                          |
| Evaluaciones       | Examen Parcial y Examen Final                              |
| Dominio            | Libre elección del equipo, sujeto a aprobación del docente |
| Repositorio        | Git/GitHub o plataforma equivalente aprobada               |
| Tecnología         | Libre elección, con justificación técnica                  |

## 3. Fundamentación académica

El sílabo orienta el curso hacia tecnologías y técnicas de construcción asociadas a problemas de tiempo de ejecución, desarrollo por contratos, programación defensiva, errores y excepciones, tolerancia a fallas, concurrencia, construcción basada en estados y tablas, configuración en tiempo de ejecución, internacionalización, sistemas distribuidos, observabilidad, rendimiento, refactorización, mantenimiento, evolución e ingeniería reversa.

En consecuencia, la elección del dominio es libre, pero el proyecto no puede reducirse a implementar funcionalidades de negocio. El equipo deberá seleccionar un problema que ofrezca oportunidades reales para aplicar las técnicas de construcción del curso y deberá justificar técnicamente cómo cada técnica mejora la solución.

## 4. Libertad de elección del proyecto

Cada equipo propondrá un proyecto propio. Puede corresponder, entre otros, a los siguientes ámbitos:

- fintech y banca
- salud y bienestar
- educación
- logística y transporte
- retail y comercio electrónico
- turismo
- agricultura
- industria y manufactura
- gobierno digital
- ciberseguridad
- inteligencia artificial y datos
- IoT y sistemas inteligentes
- servicios profesionales
- gestión empresarial
- problema social o comunitario

La lista anterior es orientativa y no limita las propuestas. El criterio central será que el problema seleccionado permita demostrar construcción de software a nivel de un curso de séptimo ciclo.

## 5. Condiciones para aprobar la propuesta

La propuesta deberá ser aprobada por el docente antes de iniciar la implementación. Se evaluará:

- Claridad y relevancia del problema.
- Existencia de usuarios, actores o consumidores identificables.
- Complejidad técnica suficiente.
- Posibilidad de aplicar varias técnicas del curso.
- Disponibilidad o posibilidad de generar datos de prueba.
- Viabilidad de implementar un prototipo funcional durante el semestre.
- Posibilidad de evolucionar la solución entre el parcial y el final.
- Posibilidad de demostrar resultados mediante pruebas, métricas o evidencias.

No se aprobarán propuestas cuya única finalidad sea desarrollar un CRUD simple sin retos significativos de construcción, o cuyo alcance no permita evidenciar las competencias del curso.

## 6. Ficha inicial de propuesta

| **Campo**            | **Contenido requerido**                           |
|----------------------|---------------------------------------------------|
| Nombre del proyecto  | Nombre del producto o solución.                   |
| Problema             | Problema concreto que se busca resolver.          |
| Usuarios/actores     | Personas, organizaciones o sistemas involucrados. |
| Objetivo             | Resultado que se espera alcanzar.                 |
| Alcance inicial      | Funcionalidades esenciales.                       |
| Complejidad técnica  | Retos de construcción previstos.                  |
| Datos                | Fuente o estrategia para obtener datos de prueba. |
| Tecnología propuesta | Lenguaje, frameworks, BD, infraestructura, etc.   |
| Técnicas SW707       | Técnicas del curso que serán aplicadas.           |
| Evolución prevista   | Cómo crecerá la solución después del parcial.     |

## 7. Objetivo general

Construir y evolucionar una solución de software sobre un problema elegido por el equipo, aplicando técnicas de construcción que permitan mejorar su correctitud, robustez, verificabilidad, concurrencia, resiliencia, observabilidad, rendimiento, mantenibilidad y capacidad de evolución.

## 8. Objetivos específicos

- Analizar los problemas de construcción y de tiempo de ejecución relevantes para el dominio seleccionado.
- Gestionar dependencias y reutilización de componentes de manera responsable.
- Aplicar contratos y programación defensiva.
- Definir una estrategia consistente para errores y excepciones.
- Identificar y resolver al menos un problema significativo de concurrencia.
- Aplicar mecanismos de tolerancia a fallas adecuados al problema.
- Utilizar estados, tablas o mecanismos equivalentes cuando el dominio lo justifique.
- Externalizar configuración e incorporar feature flags cuando corresponda.
- Construir una API o mecanismo de integración apropiado al sistema.
- Instrumentar la solución para observabilidad.
- Medir y mejorar al menos un aspecto de rendimiento.
- Refactorizar código respaldándose en pruebas.
- Aplicar técnicas de mantenimiento, ingeniería reversa y reingeniería sobre un componente propio o existente.

## 9. Principio de evaluación por competencias

No todos los proyectos requieren exactamente las mismas tecnologías. Por ello, el equipo deberá justificar la aplicabilidad de cada técnica. Cuando una técnica no sea apropiada para el dominio, deberá explicarse técnicamente por qué y proponerse una evidencia equivalente de la competencia.

Ejemplo: si un proyecto no requiere una arquitectura de microservicios, no será obligatorio dividir artificialmente el sistema. En ese caso, el equipo deberá demostrar que comprende el problema de distribución y justificar una arquitectura alternativa.

## 10. ETAPA I – EXAMEN PARCIAL

La primera etapa corresponde a las Unidades 1 y 2 y debe demostrar que el equipo puede construir una solución funcional, verificable, robusta, segura frente a entradas inválidas, capaz de manejar errores y preparada para escenarios de concurrencia y fallas.

Entregable: versión v1.0 del proyecto.

| **Componente**         | **Requisito mínimo**                                                                                     |
|------------------------|----------------------------------------------------------------------------------------------------------|
| Funcionalidad          | Prototipo funcional con un flujo de negocio completo.                                                    |
| Dependencias           | Gestión explícita de dependencias, incluyendo análisis de dependencias transitivas y riesgos.            |
| Runtime                | Al menos 2 problemas de tiempo de ejecución analizados.                                                  |
| Contratos              | Al menos 3 componentes o rutinas con precondiciones, postcondiciones y/o invariantes, según corresponda. |
| Programación defensiva | Validación de entradas y tratamiento de datos no confiables.                                             |
| Errores/excepciones    | Política de errores, excepciones y logging.                                                              |
| Concurrencia           | Al menos un escenario concurrente realista y prueba reproducible.                                        |
| Resiliencia            | Al menos 2 mecanismos apropiados al dominio.                                                             |
| Pruebas                | Pruebas automatizadas y evidencia de resultados.                                                         |
| Documentación          | README y documento técnico parcial.                                                                      |

## 11. Rúbrica del Examen Parcial

| **Criterio**                      | **Peso** |
|-----------------------------------|----------|
| Gestión de dependencias y reúso   | 10%      |
| Análisis de problemas de runtime  | 10%      |
| Design by Contract                | 15%      |
| Programación defensiva            | 10%      |
| Manejo de errores y excepciones   | 15%      |
| Concurrencia                      | 15%      |
| Tolerancia a fallas               | 15%      |
| Pruebas y evidencias              | 5%       |
| Calidad de código y documentación | 5%       |
| TOTAL                             | 100%     |


## 12. ETAPA II – EXAMEN FINAL

La segunda etapa corresponde principalmente a las Unidades 3 y 4. El equipo deberá evolucionar la versión aprobada en el parcial. No se permitirá reiniciar el proyecto como una solución completamente diferente.

| **Componente**       | **Requisito mínimo**                                                                                      |
|----------------------|-----------------------------------------------------------------------------------------------------------|
| Estados/tablas       | Máquina de estados, construcción table-driven u otra técnica equivalente cuando sea pertinente.           |
| Configuración        | Configuración externalizada y al menos un mecanismo de feature flag cuando resulte pertinente.            |
| Internacionalización | Soporte i18n/l10n cuando el dominio lo justifique; de no aplicar, justificar la decisión.                 |
| Distribución         | API REST/gRPC, mensajería u otro mecanismo de integración apropiado.                                      |
| Contenedores         | Contenerización cuando sea técnicamente pertinente.                                                       |
| Observabilidad       | Logs estructurados y métricas; trazas cuando la arquitectura lo requiera.                                 |
| Rendimiento          | Baseline, profiling/medición, identificación de cuello de botella y optimización.                         |
| Refactorización      | Code smells identificados y refactorización respaldada por pruebas.                                       |
| Mantenimiento        | Al menos 4 cambios clasificados por tipo de mantenimiento.                                                |
| Legacy               | Análisis y pruebas de caracterización sobre un componente existente o una versión deliberadamente legacy. |
| Ingeniería reversa   | Recuperación de arquitectura/dependencias a partir del código.                                            |
| Reingeniería         | Evolución o modernización incremental de un componente.                                                   |

## 13. Rúbrica del Examen Final

| **Criterio**                            | **Peso** |
|-----------------------------------------|----------|
| Estados y construcción basada en tablas | 10%      |
| Configuración e internacionalización    | 5%       |
| API / integración / distribución        | 10%      |
| Contenedorización                       | 5%       |
| Observabilidad                          | 10%      |
| Profiling y rendimiento                 | 10%      |
| Refactorización                         | 15%      |
| Mantenimiento                           | 10%      |
| Ingeniería reversa                      | 10%      |
| Reingeniería / modernización            | 10%      |
| Pruebas y evidencia técnica             | 3%       |
| Documentación y calidad del código      | 2%       |
| TOTAL                                   | 100%     |

## 14. Reto de evolución obligatorio

El equipo deberá demostrar una evolución observable entre el parcial y el final. La evolución deberá estar sustentada en Git y en métricas/evidencias.

**v0.x → v1.0 PARCIAL → v1.x → v2.0 FINAL**

La evolución puede incluir nuevas funcionalidades, pero la calificación se centrará principalmente en cómo se mejora la construcción del software.

## 15. Repositorio y trazabilidad

- El proyecto deberá utilizar Git desde la primera semana.
- Cada integrante deberá realizar contribuciones identificables.
- Los commits deberán describir cambios relevantes.
- El historial deberá conservar la versión presentada en el parcial.
- El README deberá permitir instalar, configurar, ejecutar y probar el sistema.
- Se deberá incluir .gitignore y .env.example cuando se utilicen variables de entorno.
- No deberán almacenarse secretos, claves API, contraseñas ni credenciales en el repositorio.

## 16. Estructura sugerida del repositorio

- project-name/
- src/
- tests/
- docs/
- config/
- deployment/
- scripts/
- benchmarks/
- legacy/ (si corresponde)
- Dockerfile (si corresponde)
- docker-compose.yml (si corresponde)
- README.md
- CHANGELOG.md
- .env.example
- .gitignore

## 17. Documento técnico parcial

1. Descripción del problema y usuarios.
2. Alcance y requisitos principales.
3. Arquitectura y decisiones técnicas.
4. Dependencias y reúso.
5. Problemas de runtime.
6. Contratos y programación defensiva.
7. Estrategia de errores y excepciones.
8. Concurrencia.
9. Tolerancia a fallas.
10. Pruebas y resultados.
11. Limitaciones y trabajo futuro.

## 18. Documento técnico final

1. Resumen de la evolución desde el parcial.
2. Arquitectura inicial y arquitectura evolucionada.
3. Estados, tablas y configuración.
4. Distribución e integración.
5. Observabilidad.
6. Profiling y optimización.
7. Refactorización y deuda técnica.
8. Mantenimiento y análisis de impacto.
9. Ingeniería reversa.
10. Reingeniería y estrategia de modernización.
11. Pruebas y regresión.
12. Métricas antes/después.
13. Conclusiones y lecciones aprendidas.

## 19. Cronograma de trabajo

| **Semana** | **Resultado esperado**                            |
|------------|---------------------------------------------------|
| 1          | —                                                 |
| 2          | Arquitectura inicial, repositorio y dependencias. |
| 3          | Problemas de runtime y contratos.                 |
| 4          | Programación defensiva.                           |
| 5          | Errores y excepciones.                            |
| 6          | Concurrencia.                                     |
| 7          | Resiliencia y preparación de v1.0.                |
| 8          | EXAMEN PARCIAL – versión v1.0.                    |
| 9          | Estados, tablas y configuración.                  |
| 10         | Observabilidad y rendimiento.                     |
| 11         | API/integración y contenedores.                   |
| 12         | Refactorización.                                  |
| 13         | Mantenimiento y análisis de impacto.              |
| 14         | Legacy y characterization tests.                  |
| 15         | Ingeniería reversa y reingeniería.                |
| 16         | EXAMEN FINAL – versión v2.0.                      |


## 20. Presentación y defensa

La presentación deberá centrarse en decisiones de construcción y evidencias técnicas, no únicamente en funcionalidades.

| **Evaluación**                  | **Tiempo sugerido** |
|---------------------------------|---------------------|
| Presentación del Examen Parcial | 15 minutos          |
| Defensa técnica del Parcial     | 10 minutos          |
| Presentación del Examen Final   | 20 minutos          |
| Defensa técnica del Final       | 15 minutos          |

El docente podrá seleccionar a cualquier integrante para explicar o demostrar cualquier parte del proyecto.

## 21. Preguntas orientadoras para la defensa

- ¿Por qué seleccionaron esta tecnología o dependencia?
- ¿Qué problema de runtime encontraron y cómo lo demostraron?
- ¿Qué contrato protege esta operación?
- ¿Qué ocurre ante una entrada inválida?
- ¿Dónde se produce la condición de carrera?
- ¿Cómo reprodujeron la falla concurrente?
- ¿Por qué escogieron esa estrategia de resiliencia?
- ¿Cómo detectarían el problema en producción?
- ¿Qué métrica demuestra la mejora de rendimiento?
- ¿Qué comportamiento garantizan que no cambió después de refactorizar?
- ¿Qué cambio representa mantenimiento correctivo, preventivo, perfectivo o adaptativo?
- ¿Cómo recuperaron la arquitectura del componente existente?
- ¿Por qué escogieron esa estrategia de reingeniería?

## 22. Uso de inteligencia artificial

El uso de herramientas de IA generativa está permitido como apoyo a la construcción. Sin embargo, el equipo será responsable de comprender, validar, probar y justificar todo resultado incorporado al proyecto.

El estudiante deberá ser capaz de explicar el código, identificar riesgos, validar las respuestas de la IA y demostrar las decisiones técnicas. La utilización de IA no sustituye la responsabilidad del equipo sobre la calidad del software.

## 23. Integridad académica y software de terceros

- Todo componente reutilizado deberá identificarse.
- Las dependencias deberán respetar sus licencias y condiciones de uso.
- No se aceptará presentar como propio un proyecto íntegramente obtenido de terceros.
- El equipo deberá poder explicar técnicamente cualquier parte sustantiva de la solución.
- Las fuentes de código, datasets, APIs o modelos externos deberán documentarse.

## 24. Criterio de suficiencia del proyecto

El proyecto elegido deberá ser suficientemente complejo para que las técnicas del curso sean necesarias, pero suficientemente acotado para que el equipo pueda implementar y demostrar una versión funcional durante el semestre.

La complejidad no se medirá por la cantidad de pantallas o líneas de código. Se valorará la existencia de problemas reales de construcción, la calidad de las decisiones técnicas y la evidencia que permita verificar los resultados.

## 25. Principio central del proyecto

> **No se evalúa solamente lo que el software hace; se evalúa cómo fue construido y cómo puede evolucionar.**

El proyecto deberá demostrar la siguiente evolución:

**FUNCIONAR → VERIFICARSE → FALLAR CORRECTAMENTE → RESISTIR FALLAS → SOPORTAR CONCURRENCIA → OBSERVARSE → OPTIMIZARSE → REFACTORIZARSE → MANTENERSE → EVOLUCIONAR**

## 26. Relación con el sílabo y plan de estudios

La propuesta se alinea con el sílabo de SW707, que organiza el curso en fundamentos y problemas de runtime; construcción robusta y concurrente; técnicas avanzadas y sistemas distribuidos; y evolución, mantenimiento e ingeniería reversa. También es coherente con la ubicación de SW707 en el séptimo ciclo del plan de estudios y con su prerrequisito Construcción de Software I.

La elección libre del dominio permite que los estudiantes aprovechen conocimientos previos de requerimientos, programación orientada a objetos, modelamiento de comportamiento, diseño, bases de datos y construcción de software, pero exige demostrar explícitamente las competencias propias de SW707.

## 27. Aprobación de la propuesta del equipo

| **Dato** | **Información** |
|---|---|
| Nombre del proyecto | ______ |
| Integrantes | ______ |
| Docente | ______ |
| Fecha de presentación | ______ |
| Estado | ☐ Aprobado ☐ Aprobado con observaciones ☐ No aprobado |
| Observaciones | ______ |
