const DEFAULT_LOG_LEVEL = "info"
const LOG_REPEAT_INTERVAL = 50

const RANK = {
    error: 0,
    warn: 1,
    info: 2,
    debug: 3,
}

type LevelName = keyof typeof RANK
type LogMessage = string | (() => string)

let cachedTick = NaN
let cachedRank = RANK[DEFAULT_LOG_LEVEL]
let pending: string[] = []
const lastPrinted: { [key: string]: number } = {}

function readLevel(): string | undefined {
    if (typeof Memory === "undefined" || !Memory) return undefined
    const level = Memory.LOG_LEVEL
    return typeof level === "string" ? level : undefined
}

function rankOf(name: string | undefined): number {
    if (name === "error" || name === "warn" || name === "info" || name === "debug") {
        return RANK[name]
    }
    return RANK[DEFAULT_LOG_LEVEL]
}

function rankNow(): number {
    if (typeof Game !== "undefined" && cachedTick === Game.time) return cachedRank
    cachedRank = rankOf(readLevel())
    if (typeof Game !== "undefined") cachedTick = Game.time
    return cachedRank
}

function repeated(level: LevelName, text: string): boolean {
    if (level === "error" || typeof Game === "undefined") return false
    const key = level + text
    const seen = lastPrinted[key]
    if (seen !== undefined && Game.time - seen < LOG_REPEAT_INTERVAL) return true
    lastPrinted[key] = Game.time
    return false
}

function emit(level: LevelName, color: string, label: string, message: LogMessage) {
    if (RANK[level] > rankNow()) return
    const text = typeof message === "function" ? message() : message
    if (repeated(level, text)) return
    pending.push(`<p style="color:${color}">[${label}] ${Game.time}: ${text}</p>`)
}

const log = {
    beginTick: function() {
        cachedTick = Game.time
        cachedRank = rankOf(readLevel())
        pending = []
    },
    flush: function() {
        if (!pending.length) return
        const lines = pending
        pending = []
        console.log(lines.join("\n"))
    },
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
        if (DEBUG) emit("debug", "#8cf", "DEBUG", message)
    },
    console: function(message: LogMessage) {
        emit("info", "green", "CONSOLE", message)
    },
}

export = log
