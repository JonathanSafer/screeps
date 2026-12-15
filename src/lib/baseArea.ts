import template = require("../config/template")
import u = require("./utils")

function maskFor(roomName: string, plan) {
    const cache = u.getRoomCache(roomName)
    if (cache.inside && cache.insideCut === plan.cut) return cache.inside
    const mask = new Uint8Array(2500)
    const cut = {}
    for (const packed of plan.cut.split(",")) cut[parseInt(packed)] = 1
    const terrain = Game.map.getRoomTerrain(roomName)
    const start = plan.buildings && plan.buildings.storage
        ? plan.buildings.storage[0]
        : { x: plan.x + template.centerOffset.x, y: plan.y + template.centerOffset.y }
    const queue = [start.x * 50 + start.y]
    mask[queue[0]] = 1
    while (queue.length) {
        const index = queue.pop()
        const x = Math.floor(index / 50)
        const y = index % 50
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const nx = x + dx
            const ny = y + dy
            if (nx <= 0 || ny <= 0 || nx >= 49 || ny >= 49) continue
            const next = nx * 50 + ny
            if (mask[next] || cut[next]) continue
            if (terrain.get(nx, ny) & TERRAIN_MASK_WALL) continue
            mask[next] = 1
            queue.push(next)
        }
    }
    cache.inside = mask
    cache.insideCut = plan.cut
    return mask
}

function buildingBounds(plan) {
    if (!plan.buildings) return null
    let top = 49
    let left = 49
    let bottom = 0
    let right = 0
    let found = false
    for (const type of Object.keys(plan.buildings)) {
        if (type === "road") continue
        for (const pos of plan.buildings[type]) {
            found = true
            top = Math.min(top, pos.y)
            left = Math.min(left, pos.x)
            bottom = Math.max(bottom, pos.y)
            right = Math.max(right, pos.x)
        }
    }
    if (!found) return null
    return { top, left, bottom, right }
}

const baseArea = {
    insideBase: function(room: Room, x: number, y: number) {
        const plan = room.memory.plan
        if (!plan) return false
        if (plan.v === 2) {
            if (plan.cut) return maskFor(room.name, plan)[x * 50 + y] === 1
            const bounds = buildingBounds(plan)
            if (!bounds) return false
            return x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom
        }
        const minX = plan.x - template.wallDistance
        const minY = plan.y - template.wallDistance
        const maxX = plan.x + template.dimensions.x + template.wallDistance - 1
        const maxY = plan.y + template.dimensions.y + template.wallDistance - 1
        return x > minX && x < maxX && y > minY && y < maxY
    },

    protectedBounds: function(room: Room) {
        const plan = room.memory.plan
        if (!plan || plan.v !== 2) return null
        if (!plan.cut) return buildingBounds(plan)
        const mask = maskFor(room.name, plan)
        let top = 49
        let left = 49
        let bottom = 0
        let right = 0
        let found = false
        for (let y = 0; y < 50; y++) {
            for (let x = 0; x < 50; x++) {
                if (mask[x * 50 + y] !== 1) continue
                found = true
                top = Math.min(top, y)
                left = Math.min(left, x)
                bottom = Math.max(bottom, y)
                right = Math.max(right, x)
            }
        }
        if (!found) return null
        return { top, left, bottom, right }
    },
}

export = baseArea
