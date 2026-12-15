const DEFAULT_LOG_LEVEL = "info"

const RANK = {
    error: 0,
    warn: 1,
    info: 2,
    debug: 3,
}

type LevelName = keyof typeof RANK
type LogMessage = string | (() => string)

function readLevel(): string | undefined {
    if (typeof Memory === "undefined" || !Memory) return undefined
    const level = Memory.LOG_LEVEL
    return typeof level === "string" ? level : undefined
}

function activeRank(): number {
    const name = readLevel()
    if (name === "error" || name === "warn" || name === "info" || name === "debug") {
        return RANK[name]
    }
    return RANK[DEFAULT_LOG_LEVEL]
}

function emit(level: LevelName, color: string, label: string, message: LogMessage) {
    if (RANK[level] > activeRank()) return
    const text = typeof message === "function" ? message() : message
    console.log(`<p style="color:${color}">[${label}] ${Game.time}: ${text}</p>`)
}

const log = {
    error: function(message: LogMessage) {
        emit("error", "red", "ERROR", message)
    },
    warn: function(message: LogMessage) {
        emit("warn", "orange", "WARNING", message)
    },
    warning: function(message: LogMessage) {
        emit("warn", "orange", "WARNING", message)
    },
    info: function(message: LogMessage) {
        emit("info", "yellow", "INFO", message)
    },
    debug: function(message: LogMessage) {
        emit("debug", "#8cf", "DEBUG", message)
    },
    console: function(message: LogMessage) {
        emit("info", "green", "CONSOLE", message)
    },
}

export = log
