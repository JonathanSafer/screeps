var assert = require("assert")
require("./lib")
const log = require("../built/lib/log.js")

function capture(fn) {
    const lines = []
    const original = console.log
    console.log = function(line) { lines.push(line) }
    try {
        fn()
    } finally {
        console.log = original
    }
    return lines
}

describe("log", function() {
    beforeEach(function() {
        Game.time = 1
        delete Memory.LOG_LEVEL
    })

    it("prints info and skips debug message builders at the default level", function() {
        let built = 0
        const lines = capture(function() {
            log.info("visible")
            log.debug(function() {
                built++
                return "hidden " + JSON.stringify({ n: built })
            })
        })
        assert.strictEqual(built, 0)
        assert.strictEqual(lines.length, 1)
        assert.ok(lines[0].indexOf("[INFO]") !== -1)
        assert.ok(lines[0].indexOf("visible") !== -1)
    })

    it("prints debug when Memory.LOG_LEVEL is debug", function() {
        Memory.LOG_LEVEL = "debug"
        let built = 0
        const lines = capture(function() {
            log.debug(function() {
                built++
                return "shown"
            })
        })
        assert.strictEqual(built, 1)
        assert.strictEqual(lines.length, 1)
        assert.ok(lines[0].indexOf("[DEBUG]") !== -1)
        assert.ok(lines[0].indexOf("shown") !== -1)
    })

    it("falls back to info when Memory.LOG_LEVEL is missing or unknown", function() {
        const missing = capture(function() {
            log.info("kept")
            log.debug("dropped")
        })
        assert.strictEqual(missing.length, 1)

        Memory.LOG_LEVEL = "loud"
        const unknown = capture(function() {
            log.info("kept")
            log.debug("dropped")
        })
        assert.strictEqual(unknown.length, 1)
        assert.ok(unknown[0].indexOf("[INFO]") !== -1)
    })

    it("error still prints when the level is error", function() {
        Memory.LOG_LEVEL = "error"
        const lines = capture(function() {
            log.error("bad")
            log.warning("nope")
            log.info("nope")
        })
        assert.strictEqual(lines.length, 1)
        assert.ok(lines[0].indexOf("[ERROR]") !== -1)
    })
})
