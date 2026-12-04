# MeMo-AI

**Orquestación con memoria persistente para [OpenCode](https://opencode.ai).**

MeMo-AI instala y configura un stack pequeño y opinionado: un agente primario
orquestador, subagentes opcionales, un servidor de memoria persistente
([Engram](https://github.com/Gentleman-Programming/engram)), comandos de barra,
skills y un plugin TUI que dibuja el wordmark de MeMo-AI.

Es un único binario Go sin dependencias en tiempo de ejecución. Solo edita los
archivos de OpenCode que le pertenecen, guarda una copia de tu configuración
antes de cambiarla y puede eliminar todo lo que instaló.

> [Read in English](README.md)

---

## Por qué

Los agentes de código olvidan. Vuelven a preguntar decisiones, releen los
mismos archivos y pierden el hilo después de una compactación. MeMo-AI hace que
la memoria y la evidencia sean parte del flujo de trabajo, no un añadido:

- **Recuerda antes de preguntar** — recupera contexto de Engram (`mem_context`, `mem_search`).
- **Orquesta a propósito** — ODD: autoriza, explora, clasifica, trabaja en línea por defecto y
  delega solo por un trigger concreto.
- **Demuestra antes de declarar terminado** — cada cierre incluye un comando y su resultado.
- **Persiste lo importante** — decisiones, arreglos y handoffs duraderos se guardan en Engram.

## Requisitos

- **OpenCode v2** en `PATH` (o `OPENCODE_BIN`).
- **Go 1.23+** solo si compilas desde el código.
- **Engram** es opcional. MeMo-AI puede detectarlo o descargar la última versión verificada por ti.
- Un runtime de modelos locales (Ollama, LM Studio, vLLM) es opcional. Cualquier `provider/model` que OpenCode acepte funciona.

## Instalación

### Desde el código

```sh
git clone https://github.com/luisccalderon/MeMo-AI.git
cd MeMo-AI
make build
./bin/memo-ai install
```

### Con el script de instalación

```sh
./scripts/install.sh          # compila este checkout e instala en ~/.local/bin
```

### Con Go

```sh
go install github.com/luisccalderon/MeMo-AI/cmd/memo-ai@latest
memo-ai install
```

## Inicio rápido

```sh
memo-ai                 # asistente interactivo (español por defecto)
memo-ai --lang en       # asistente interactivo en inglés
memo-ai install --yes   # acepta los valores recomendados
memo-ai doctor          # verifica la instalación
memo-ai agents          # lista agentes, modelos y configuración actual
```

### El asistente interactivo

Los menús se manejan con las flechas (`↑`/`↓` o `j`/`k`) y `Enter`. En las listas de
selección múltiple, `Espacio` marca o desmarca una opción y `a` las marca todas. `Ctrl+C` sale
sin escribir nada. Si stdin no es una terminal, el asistente vuelve a las preguntas numeradas.

1. **Cuentas de proveedores.** Registra primero en OpenCode todas las cuentas que quieras usar
   (`opencode auth login`, por ejemplo Anthropic y OpenAI). El asistente muestra los proveedores
   que reporta `opencode models` y puede lanzar `opencode auth login` antes de continuar.
2. **Agente principal y subagentes.** Elige el agente principal, si quieres subagentes y cuáles.
3. **Modelos.** Elige un proveedor y luego uno de sus modelos para el orquestador. Para los
   subagentes puedes heredar el modelo principal, usar uno para todos o elegir uno por subagente
   (por ejemplo, Claude orquesta y OpenAI explora y escribe).

**Quién escribe código.** Con `memo-writer` activo, el instalador le deniega a
`memo-orchestrator` el permiso `edit` (`edit`, `write`, `patch`), así que todo cambio de código
se delega en `memo-writer`. El orquestador conserva la shell para tests, builds y git. Sin
`memo-writer`, el orquestador escribe el código directamente.

Ejemplos no interactivos:

```sh
# Usa un modelo local de Ollama y activa el stack completo de subagentes
memo-ai install --yes --model ollama/qwen3:8b

# Mantenlo en línea: sin subagentes ni plugin TUI
memo-ai install --yes --no-subagents --no-plugin

# Usa el agente build integrado como primario, solo con memoria
memo-ai install --yes --agent build --model anthropic/claude-sonnet-4-5 --no-subagents
```

Después abre OpenCode y ejecuta `/memo`.

## Qué se instala

Todo vive bajo el directorio global de configuración de OpenCode
(`${XDG_CONFIG_HOME:-~/.config}/opencode`):

| Ruta | Propósito |
| --- | --- |
| `agents/memo-*.md` | Orquestador más subagentes explorer, writer, reviewer y curator |
| `skills/memo-*/SKILL.md` | Procedimientos de memoria, delegación, handoff y modelos locales |
| `commands/memo*.md` | `/memo`, `/memo-recall`, `/memo-remember`, `/memo-handoff`, `/memo-review`, `/memo-agents` |
| `plugins/memo-ai/` | Wordmark TUI, badge `MEMO`, comandos `MeMo-AI · About` y `MeMo-AI · Usage`, y herramienta `memo_status` |
| `memo-ai/state.json` | Manifiesto de archivos instalados y sus hashes SHA-256 |
| `memo-ai/backups/` | Copias de configuración y archivos creadas antes de escribir |

`opencode.json` (u `opencode.jsonc`) se fusiona, no se reemplaza:

- `default_agent` y `model` apuntan a tus elecciones.
- `agents.<primario>.permissions` recibe una política ordenada de subagentes.
- `mcp.servers.engram` se añade cuando Engram está activo.
- `experimental.subagent_depth` se fija en `1` cuando hay subagentes.

Las claves existentes, los comentarios fuera de los límites de JSONC y la
configuración no relacionada se conservan. Los comentarios JSONC se pierden al
reescribir el archivo y siempre se mantiene una copia de seguridad.

## Agentes

| Agente | Modo | Rol |
| --- | --- | --- |
| `memo-orchestrator` | primario | Por defecto con memoria primero: recupera, enruta, verifica, persiste. |
| `memo-explorer` | subagente | Mapa de código de solo lectura con evidencia `path:line`. |
| `memo-writer` | subagente | Una unidad de implementación acotada con superficie de edición disjunta. |
| `memo-reviewer` | subagente | Revisión independiente de solo lectura, ordenada por severidad. |
| `memo-curator` | subagente | Consolida hallazgos duraderos en Engram. |

Los subagentes son opcionales y están limitados a profundidad 1. Cuando se
desactivan, el agente primario recibe `deny subagent *` y hace todo el trabajo
en línea.

## Cómo funciona el orquestador

`memo-orchestrator` ejecuta un ciclo fijo en cada petición:

1. **Autoriza** — solo lectura salvo que la petición autorice un cambio.
2. **Recuerda** — recupera contexto del proyecto desde Engram antes de preguntar.
3. **Explora** — lee el código existente primero.
4. **Clasifica** — las tareas pequeñas quedan en línea; las grandes reciben un documento de
   feature.
5. **Implementa** — una unidad verificable a la vez, test-first cuando aplica.
6. **Verifica** — reporta `comando → resultado`.
7. **Persiste** — guarda conocimiento duradero y cierra sesiones sustanciales.

La delegación es opt-in por trigger: presupuesto de evidencia, mapeo, writers en paralelo,
context backstop, trabajo por acción, verificación de alto riesgo y curaduría de memoria. Todo
handoff declara objetivo, superficies de edición permitidas, restricciones, invariantes,
criterio de aceptación y formato de retorno. Todo cambio de código cierra con una línea `Risk:`.

### Política de commits

- **Supervisado (default):** sin commit, push, publish, merge ni release salvo que lo pidas.
- **Autónomo:** cuando declaras explícitamente una ejecución automática, headless o sin
  supervisión, el orquestador puede crear commits de unidades de trabajo en una rama de feature
  con mensajes Conventional Commits. Push, pull requests, merge, release y operaciones git
  destructivas siguen requiriendo una petición explícita.

## Comandos y skills

| Comando | Qué hace |
| --- | --- |
| `/memo` | Muestra la configuración activa de memoria y orquestación. |
| `/memo-recall <tema>` | Busca en la memoria del proyecto y responde con evidencia. |
| `/memo-remember` | Guarda una decisión, arreglo o descubrimiento duradero. |
| `/memo-handoff` | Escribe un resumen reanudable antes de pausar o compactar. |
| `/memo-review` | Ejecuta una revisión independiente de solo lectura. |
| `/memo-agents` | Explica los agentes instalados y el enrutamiento. |

OpenCode invoca las skills automáticamente cuando su descripción coincide con
la tarea: `memo-memory`, `memo-delegation`, `memo-handoff`, `memo-local-models`.

## Plugin TUI

El plugin incluido se instala en `plugins/memo-ai/` y se descubre
automáticamente. Proporciona:

- El wordmark de MeMo-AI en `home.footer`. Toma los colores del tema activo (Vesper cuando
  falta un token) y pasa a una marca de una línea en terminales pequeñas.
- Un badge `MEMO` con indicador de Engram en vivo: `●` conectado, `◌` arrancando, `●` rojo con
  error, `○` sin configurar.
- Un bloque en la barra lateral de la sesión con el proyecto Engram activo y sus últimas
  memorias, el coste (con la parte de los subagentes), el uso de contexto y, al final,
  los subagentes de la sesión y su estado.
  Inicia el daemon HTTP local de Engram si hace falta; `MEMO_ENGRAM_AUTOSTART=0` lo desactiva.
- Un comando de paleta `MeMo-AI · About` y el comando `/memo-about`.
- Un panel de Uso a pantalla completa (actividad, modelos, herramientas y proyectos)
  mediante `MeMo-AI · Usage` o `/memo-usage`. El historial local no incluye cuotas del plan.
- Una herramienta `memo_status` del lado del servidor para los agentes.
- Un hook de compactación que pide que el resumen empiece con una orden de handoff a Engram,
  para que el agente guarde un resumen de sesión antes de continuar. No actúa mientras está
  activo el plugin adaptador de Engram, porque ese plugin ya inyecta la suya.

Desactívalo con `--no-plugin`. Reconfigura con `memo-ai configure` en cualquier
momento.

## Memoria con Engram

MeMo-AI configura Engram como servidor MCP local:

```json
{
  "mcp": {
    "servers": {
      "engram": {
        "type": "local",
        "command": ["/usr/bin/engram", "mcp", "--tools=agent"]
      }
    }
  }
}
```

Si falta Engram:

```sh
memo-ai engram status
memo-ai engram install   # descarga la última release y verifica su checksum
```

Consulta [docs/engram.md](docs/engram.md) para el protocolo de memoria y la
solución de problemas.

## Modelos locales

MeMo-AI detecta Ollama (`:11434`), LM Studio (`:1234`) y vLLM (`:8000`) y ofrece
sus modelos durante el asistente. También puedes escribir manualmente cualquier
`provider/model` que OpenCode soporte.

```sh
memo-ai install --yes --model ollama/qwen3:8b
memo-ai install --yes --model lmstudio/qwen2.5-coder-7b
```

Consulta [docs/local-models.md](docs/local-models.md) para capacidad de
herramientas y ventanas de contexto.

## Seguridad

- Solo se eliminan los archivos registrados en `memo-ai/state.json`.
- Los archivos que modificaste se omiten salvo que uses `--force`.
- La configuración se restaura desde la copia previa al instalar al desinstalar.
- `--dry-run` muestra cada escritura planeada sin tocar el disco.
- El orquestador solo commitea en una ejecución autónoma declarada; push, pull requests, merge
  y release siempre requieren una petición explícita.
- Ningún dato sale de tu máquina salvo la descarga opcional de la release de Engram.

```sh
memo-ai uninstall          # restaura la configuración y elimina lo instalado
memo-ai uninstall --force  # también elimina archivos que modificaste
```

## Referencia de comandos

```text
memo-ai [comando] [flags]

Comandos
  install       Instala o reconfigura el stack (interactivo)
  configure     Reconfigura agentes, modelo y subagentes
  doctor        Diagnóstico de solo lectura (--json soportado)
  agents        Lista agentes, modelos locales y configuración actual
  engram        Estado o instalación de Engram
  uninstall     Elimina solo lo que instaló MeMo-AI
  version       Muestra la versión

Flags globales
  --lang es|en
  --yes
  --dry-run
  --agent <id>
  --model <provider/model>
  --subagent-model <provider/model>
  --no-subagents
  --no-engram
  --no-plugin
  --install-engram
  --force
  --restore
  --json
```

## Desarrollo

```sh
make test     # go test ./...
make vet      # go vet ./...
make fmt      # gofmt -w
make build    # bin/memo-ai
make install  # instala en PREFIX/bin
```

Estructura del proyecto:

```text
cmd/memo-ai/            punto de entrada
internal/cli/           parsing de flags, asistente, comandos
internal/install/       escritura de assets, fusión de config, política de subagentes
internal/uninstall/     eliminación segura y restauración de config
internal/config/        carga/guardado JSONC y helpers anidados
internal/detect/        detección de OpenCode, Engram y modelos locales
internal/doctor/        diagnósticos
internal/engram/        descarga, checksum e instalación de releases
internal/assets/files/  agentes, skills, comandos y plugin embebidos
packages/opencode-memo/ paquete fuente del plugin
```

Consulta [docs/architecture.md](docs/architecture.md) para el ciclo de
instalación y el modelo de datos.

## Licencia

[MIT](LICENSE)
