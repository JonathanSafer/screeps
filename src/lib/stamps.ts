import template = require("../config/template")
import { distanceTransform } from "./distanceTransform"

const OFFSET_X = template.offset.x
const OFFSET_Y = template.offset.y
const STEPS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]

interface Tile { x: number, y: number }
interface Piece extends Tile { type: string }
interface Placed { [type: string]: Tile[] }

const REQUIRED = {
    spawn: 3,
    extension: 60,
    lab: 10,
    tower: 6,
    storage: 1,
    terminal: 1,
    link: 1,
    powerSpawn: 1,
    nuker: 1,
    observer: 1,
    factory: 1,
}

const pieces: Piece[] = []
for (const type of Object.keys(template.buildings)) {
    for (const pos of template.buildings[type].pos) {
        pieces.push({ type, x: pos.x - OFFSET_X, y: pos.y - OFFSET_Y })
    }
}
const spawns = pieces.filter(piece => piece.type === "spawn")
const coreTypes = { spawn: 1, storage: 1, terminal: 1, link: 1, powerSpawn: 1, nuker: 1, factory: 1, observer: 1 }
const core = pieces.filter(piece => coreTypes[piece.type] || (piece.type === "extension" && bySpawn(piece)))
const labs = pieces.filter(piece => piece.type === "lab")
const towers = pieces.filter(piece => piece.type === "tower")
const roads = pieces.filter(piece => piece.type === "road")
const structures = pieces.filter(piece => piece.type !== "road")
const EDGE = 6

function bySpawn(piece: Piece) {
    for (const spawn of spawns) {
        if (Math.max(Math.abs(spawn.x - piece.x), Math.abs(spawn.y - piece.y)) <= 2) return true
    }
    return false
}

function key(x: number, y: number) {
    return y * 50 + x
}

function openTile(isOpen: (x: number, y: number) => boolean, x: number, y: number) {
    return x > 0 && x < 49 && y > 0 && y < 49 && isOpen(x, y)
}

function anchorForSpawn(spawn: Tile) {
    return { x: spawn.x - spawns[0].x, y: spawn.y - spawns[0].y }
}

function fits(anchor: Tile, group: Piece[], isOpen: (x: number, y: number) => boolean, used: Set<number>) {
    for (const piece of group) {
        const x = anchor.x + piece.x
        const y = anchor.y + piece.y
        if (!openTile(isOpen, x, y) || used.has(key(x, y))) return false
    }
    return true
}

function occupy(anchor: Tile, group: Piece[], placed: Placed, used: Set<number>) {
    for (const piece of group) {
        const tile = { x: anchor.x + piece.x, y: anchor.y + piece.y }
        used.add(key(tile.x, tile.y))
        if (!placed[piece.type]) placed[piece.type] = []
        placed[piece.type].push(tile)
    }
}

function walkDistance(isOpen: (x: number, y: number) => boolean, origin: Tile) {
    const dist = new Int16Array(2500)
    dist.fill(-1)
    const queue: number[] = []
    const push = (x: number, y: number, distance: number) => {
        if (!openTile(isOpen, x, y)) return
        const index = key(x, y)
        if (dist[index] !== -1) return
        dist[index] = distance
        queue.push(index)
    }
    if (openTile(isOpen, origin.x, origin.y)) push(origin.x, origin.y, 0)
    else {
        for (const [dx, dy] of STEPS) push(origin.x + dx, origin.y + dy, 0)
    }
    let read = 0
    while (read < queue.length) {
        const index = queue[read++]
        const x = index % 50
        const y = Math.floor(index / 50)
        const next = dist[index] + 1
        for (const [dx, dy] of STEPS) {
            const nx = x + dx
            const ny = y + dy
            if (dx && dy && !openTile(isOpen, x + dx, y) && !openTile(isOpen, x, y + dy)) continue
            if (!openTile(isOpen, nx, ny)) continue
            const nIndex = key(nx, ny)
            if (dist[nIndex] !== -1) continue
            dist[nIndex] = next
            queue.push(nIndex)
        }
    }
    return dist
}

function walked(field: Int16Array, x: number, y: number) {
    if (x <= 0 || y <= 0 || x >= 49 || y >= 49) return 250
    const distance = field[key(x, y)]
    return distance < 0 ? 250 : distance
}

function reach(a: Tile, x: number, y: number) {
    return Math.max(Math.abs(a.x - x), Math.abs(a.y - y))
}

function upgradeContainer(controller: Tile, isOpen: (x: number, y: number) => boolean) {
    let best: Tile = null
    let bestScore = -1
    for (let y = controller.y - 3; y <= controller.y + 3; y++) {
        for (let x = controller.x - 3; x <= controller.x + 3; x++) {
            if (!openTile(isOpen, x, y) || reach(controller, x, y) === 0 || reach(controller, x, y) > 3) continue
            let score = 0
            for (let ny = y - 1; ny <= y + 1; ny++) {
                for (let nx = x - 1; nx <= x + 1; nx++) {
                    if (nx === x && ny === y) continue
                    if (openTile(isOpen, nx, ny) && reach(controller, nx, ny) <= 3) score++
                }
            }
            if (score > bestScore) {
                best = { x, y }
                bestScore = score
            }
        }
    }
    return best
}

function addSourceKeepout(reserve: Set<number>, sources: Tile[], isOpen: (x: number, y: number) => boolean) {
    for (const source of sources) {
        for (let y = source.y - 2; y <= source.y + 2; y++) {
            for (let x = source.x - 2; x <= source.x + 2; x++) {
                if (openTile(isOpen, x, y) && reach(source, x, y) <= 2) reserve.add(key(x, y))
            }
        }
    }
}

function nearMineral(mineral: Tile | null | undefined, x: number, y: number) {
    return !!mineral && reach(mineral, x, y) <= 1
}

function reserveAround(controller: Tile, container: Tile, isOpen: (x: number, y: number) => boolean) {
    const reserve = new Set<number>()
    for (let y = controller.y - 4; y <= controller.y + 4; y++) {
        for (let x = controller.x - 4; x <= controller.x + 4; x++) {
            if (openTile(isOpen, x, y) && reach(controller, x, y) <= 3) reserve.add(key(x, y))
        }
    }
    if (!container) return reserve
    reserve.add(key(container.x, container.y))
    for (const [dx, dy] of STEPS) {
        const x = container.x + dx
        const y = container.y + dy
        if (x > 0 && y > 0 && x < 49 && y < 49) reserve.add(key(x, y))
    }
    return reserve
}

function walkFrom(isOpen: (x: number, y: number) => boolean, seeds: Tile[]) {
    const dist = new Int16Array(2500)
    dist.fill(-1)
    const queue: number[] = []
    for (const seed of seeds) {
        if (!openTile(isOpen, seed.x, seed.y) || dist[key(seed.x, seed.y)] !== -1) continue
        dist[key(seed.x, seed.y)] = 0
        queue.push(key(seed.x, seed.y))
    }
    let read = 0
    while (read < queue.length) {
        const index = queue[read++]
        const x = index % 50
        const y = Math.floor(index / 50)
        const next = dist[index] + 1
        for (const [dx, dy] of STEPS) {
            const nx = x + dx
            const ny = y + dy
            if (dx && dy && !openTile(isOpen, x + dx, y) && !openTile(isOpen, x, y + dy)) continue
            if (!openTile(isOpen, nx, ny)) continue
            const nIndex = key(nx, ny)
            if (dist[nIndex] !== -1) continue
            dist[nIndex] = next
            queue.push(nIndex)
        }
    }
    return dist
}

function outsideReserve(controller: Tile, reserve: Set<number>, isOpen: (x: number, y: number) => boolean) {
    const seeds: Tile[] = []
    for (let y = 1; y < 49; y++) {
        for (let x = 1; x < 49; x++) {
            if (!openTile(isOpen, x, y) || reserve.has(key(x, y))) continue
            for (const [dx, dy] of STEPS) {
                const nx = x + dx
                const ny = y + dy
                if (reserve.has(key(nx, ny))) {
                    seeds.push({ x, y })
                    break
                }
            }
        }
    }
    return seeds
}

function stripReserveRoads(placed: Placed, used: Set<number>, reserve: Set<number>) {
    if (!placed.road) return
    placed.road = placed.road.filter(tile => {
        if (!reserve.has(key(tile.x, tile.y))) return true
        used.delete(key(tile.x, tile.y))
        return false
    })
}

function layPath(from: Tile, goal: (x: number, y: number) => boolean, stepOk: (x: number, y: number) => boolean, placed: Placed, used: Set<number>) {
    const prev = new Int16Array(2500)
    prev.fill(-2)
    const start = key(from.x, from.y)
    prev[start] = -1
    const queue = [start]
    let read = 0
    let found = -1
    while (read < queue.length) {
        const index = queue[read++]
        const x = index % 50
        const y = Math.floor(index / 50)
        if (index !== start && goal(x, y)) {
            found = index
            break
        }
        for (const [dx, dy] of STEPS) {
            const nx = x + dx
            const ny = y + dy
            if (dx && dy && !stepOk(x + dx, y) && !stepOk(x, y + dy)) continue
            if (!stepOk(nx, ny)) continue
            const nIndex = key(nx, ny)
            if (prev[nIndex] !== -2) continue
            prev[nIndex] = index
            queue.push(nIndex)
        }
    }
    if (found < 0) return false
    let cursor = found
    while (cursor !== start && cursor >= 0) {
        const x = cursor % 50
        const y = Math.floor(cursor / 50)
        if (!used.has(key(x, y))) addTile(placed, "road", { x, y }, used)
        cursor = prev[cursor]
    }
    return true
}

function linkOutside(placed: Placed, used: Set<number>, roadBlock: Set<number>, keepout: Set<number>, container: Tile, sources: Tile[], isOpen: (x: number, y: number) => boolean) {
    stripReserveRoads(placed, used, keepout)
    const spawn = placed.spawn[0]
    const deliveries: Tile[] = []
    for (const [dx, dy] of STEPS) {
        const x = container.x + dx
        const y = container.y + dy
        if (openTile(isOpen, x, y)) deliveries.push({ x, y })
    }
    deliveries.sort((a, b) => Math.max(Math.abs(a.x - spawn.x), Math.abs(a.y - spawn.y)) - Math.max(Math.abs(b.x - spawn.x), Math.abs(b.y - spawn.y)))
    const roadOk = (x: number, y: number, goalX: number, goalY: number) => {
        if (x === goalX && y === goalY) return openTile(isOpen, x, y)
        if (!openTile(isOpen, x, y) || roadBlock.has(key(x, y))) return false
        if (!used.has(key(x, y))) return true
        return !!placed.road && placed.road.some(tile => tile.x === x && tile.y === y)
    }
    for (const delivery of deliveries) {
        if (layPath(spawn, (x, y) => x === delivery.x && y === delivery.y, (x, y) => roadOk(x, y, delivery.x, delivery.y), placed, used)) break
    }
    for (const source of sources) {
        layPath(spawn, (x, y) => reach(source, x, y) <= 1 && openTile(isOpen, x, y), (x, y) => roadOk(x, y, -1, -1), placed, used)
    }
}

function travelCost(anchor: Tile, sourceFields: Int16Array[], controllerField: Int16Array) {
    const x = anchor.x + spawns[0].x
    const y = anchor.y + spawns[0].y
    let travel = walked(controllerField, x, y) * 2
    for (const field of sourceFields) travel += walked(field, x, y) * 3
    return travel
}

function scoreAnchor(anchor: Tile, openDist: Uint16Array, sourceFields: Int16Array[], controllerField: Int16Array) {
    const x = anchor.x + spawns[0].x
    const y = anchor.y + spawns[0].y
    const open = (x > 0 && y > 0 && x < 49 && y < 49) ? (openDist[key(x, y)] || 0) : 0
    return open - travelCost(anchor, sourceFields, controllerField) * 20
}

function anchorOnSpawn(anchor: Tile, fixed: Tile) {
    for (const spawn of spawns) {
        if (Math.max(Math.abs(anchor.x + spawn.x - fixed.x), Math.abs(anchor.y + spawn.y - fixed.y)) <= 1) return true
    }
    return false
}

function bestAnchor(group: Piece[], isOpen: (x: number, y: number) => boolean, used: Set<number>, openDist: Uint16Array, sourceFields: Int16Array[], controllerField: Int16Array, near?: (anchor: Tile) => boolean) {
    let best = null
    let bestScore = -Infinity
    for (let y = 1; y < 49; y++) {
        for (let x = 1; x < 49; x++) {
            const anchor = { x, y }
            if (near && !near(anchor)) continue
            if (!fits(anchor, group, isOpen, used)) continue
            const score = scoreAnchor(anchor, openDist, sourceFields, controllerField)
            if (score > bestScore) {
                best = anchor
                bestScore = score
            }
        }
    }
    return best
}

function placeShape(group: Tile[], origin: Tile, isOpen: (x: number, y: number) => boolean, used: Set<number>) {
    let minX = Infinity
    let minY = Infinity
    for (const tile of group) {
        minX = Math.min(minX, tile.x)
        minY = Math.min(minY, tile.y)
    }
    const shape = group.map(tile => ({ x: tile.x - minX, y: tile.y - minY }))
    let maxX = 0
    let maxY = 0
    for (const tile of shape) {
        maxX = Math.max(maxX, tile.x)
        maxY = Math.max(maxY, tile.y)
    }
    let best = null
    let bestDistance = Infinity
    for (let y = 1; y < 49 - maxY; y++) {
        for (let x = 1; x < 49 - maxX; x++) {
            let ok = true
            for (const tile of shape) {
                const wx = x + tile.x
                const wy = y + tile.y
                if (!openTile(isOpen, wx, wy) || used.has(key(wx, wy))) {
                    ok = false
                    break
                }
            }
            if (!ok) continue
            const distance = Math.max(Math.abs(x + maxX / 2 - origin.x), Math.abs(y + maxY / 2 - origin.y))
            if (distance < bestDistance) {
                best = { x, y }
                bestDistance = distance
            }
        }
    }
    if (!best) return null
    return {
        dx: best.x - minX,
        dy: best.y - minY,
        distance: bestDistance,
        tiles: shape.map(tile => ({ x: best.x + tile.x, y: best.y + tile.y })),
    }
}

function placeRoads(group: Piece[], dx: number, dy: number, isOpen: (x: number, y: number) => boolean, placed: Placed, used: Set<number>) {
    for (const road of roads) {
        if (!group.some(piece => Math.max(Math.abs(road.x - piece.x), Math.abs(road.y - piece.y)) <= 1)) continue
        const tile = { x: road.x + dx, y: road.y + dy }
        if (!openTile(isOpen, tile.x, tile.y) || used.has(key(tile.x, tile.y))) continue
        addTile(placed, "road", tile, used)
    }
}

function blocksSpawn(placed: Placed, x: number, y: number) {
    for (const type of Object.keys(placed)) {
        if (type === "road") continue
        if (placed[type].some(tile => tile.x === x && tile.y === y)) return true
    }
    return false
}

function spawnStaysOpen(placed: Placed, terrainOpen: (x: number, y: number) => boolean, block: Tile) {
    if (!placed.spawn) return true
    for (const spawn of placed.spawn) {
        if (Math.max(Math.abs(spawn.x - block.x), Math.abs(spawn.y - block.y)) > 1) continue
        let open = 0
        for (const [dx, dy] of STEPS) {
            const x = spawn.x + dx
            const y = spawn.y + dy
            if (x === block.x && y === block.y) continue
            if (!terrainOpen(x, y) || blocksSpawn(placed, x, y)) continue
            open++
        }
        if (open < 2) return false
    }
    return true
}

function nearestOpen(origin: Tile, isOpen: (x: number, y: number) => boolean, used: Set<number>, limit: number, placed: Placed, terrainOpen: (x: number, y: number) => boolean) {
    let best = null
    let bestDistance = Infinity
    for (let y = 1; y < 49; y++) {
        for (let x = 1; x < 49; x++) {
            if (!openTile(isOpen, x, y) || used.has(key(x, y))) continue
            if (!spawnStaysOpen(placed, terrainOpen, { x, y })) continue
            const distance = Math.max(Math.abs(x - origin.x), Math.abs(y - origin.y))
            if (distance > limit || distance >= bestDistance) continue
            best = { x, y }
            bestDistance = distance
        }
    }
    return best
}

const ORTHO = STEPS.slice(0, 4)

function extensionBlocked(placed: Placed) {
    const blocked = new Set<number>()
    for (const type of Object.keys(placed)) {
        if (type === "road") continue
        for (const tile of placed[type] || []) blocked.add(key(tile.x, tile.y))
    }
    return blocked
}

function floodFrom(terrainOpen: (x: number, y: number) => boolean, blocked: Set<number>, origins: Tile[]) {
    const walk = (x: number, y: number) => openTile(terrainOpen, x, y) && !blocked.has(key(x, y))
    const dist = new Int16Array(2500)
    dist.fill(-1)
    const queue: number[] = []
    const push = (x: number, y: number, distance: number) => {
        if (!walk(x, y)) return
        const index = key(x, y)
        if (dist[index] !== -1) return
        dist[index] = distance
        queue.push(index)
    }
    for (const origin of origins) {
        for (const [dx, dy] of STEPS) push(origin.x + dx, origin.y + dy, 0)
    }
    let read = 0
    while (read < queue.length) {
        const index = queue[read++]
        const x = index % 50
        const y = Math.floor(index / 50)
        const next = dist[index] + 1
        for (const [dx, dy] of STEPS) {
            if (dx && dy && !walk(x + dx, y) && !walk(x, y + dy)) continue
            push(x + dx, y + dy, next)
        }
    }
    return { dist, walk }
}

function standDistance(tile: Tile, dist: Int16Array, walk: (x: number, y: number) => boolean) {
    let best = -1
    for (const [dx, dy] of STEPS) {
        const x = tile.x + dx
        const y = tile.y + dy
        if (!walk(x, y)) continue
        const distance = dist[key(x, y)]
        if (distance < 0) continue
        if (best < 0 || distance < best) best = distance
    }
    return best
}

function placedBounds(placed: Placed) {
    let minX = 48
    let minY = 48
    let maxX = 1
    let maxY = 1
    for (const type of Object.keys(placed)) {
        if (type === "road" || type === "extension") continue
        for (const tile of placed[type] || []) {
            minX = Math.min(minX, tile.x)
            minY = Math.min(minY, tile.y)
            maxX = Math.max(maxX, tile.x)
            maxY = Math.max(maxY, tile.y)
        }
    }
    return { minX, minY, maxX, maxY }
}

function stripExtensions(placed: Placed, used: Set<number>) {
    if (!placed.extension) return
    for (const tile of placed.extension) used.delete(key(tile.x, tile.y))
    placed.extension = []
}

function layExtensionClovers(placed: Placed, used: Set<number>, terrainOpen: (x: number, y: number) => boolean, aroundBase: (x: number, y: number) => boolean) {
    stripExtensions(placed, used)
    const origins = [placed.storage && placed.storage[0], placed.spawn && placed.spawn[0]].filter(Boolean)
    const storage = origins[0]
    const hub = placedBounds(placed)
    const inHub = (x: number, y: number, pad: number) => x >= hub.minX - pad && x <= hub.maxX + pad && y >= hub.minY - pad && y <= hub.maxY + pad
    for (const pad of [3, 5, 8]) {
        if (placed.extension.length >= REQUIRED.extension) break
        for (let guard = 0; guard < 40 && placed.extension.length < REQUIRED.extension; guard++) {
            const blocked = extensionBlocked(placed)
            const { dist, walk } = floodFrom(terrainOpen, blocked, origins)
            let best = null
            for (let y = 1; y < 49; y++) {
                for (let x = 1; x < 49; x++) {
                    if (!aroundBase(x, y) || !inHub(x, y, pad) || used.has(key(x, y))) continue
                    let entrance = null
                    let entranceDist = 9999
                    const spots = []
                    for (const [dx, dy] of ORTHO) {
                        const nx = x + dx
                        const ny = y + dy
                        if (walk(nx, ny)) {
                            const distance = dist[key(nx, ny)]
                            if (distance >= 0 && distance < entranceDist) {
                                entrance = { x: nx, y: ny }
                                entranceDist = distance
                            }
                        }
                        if (aroundBase(nx, ny) && inHub(nx, ny, pad) && !used.has(key(nx, ny)) && spawnStaysOpen(placed, terrainOpen, { x: nx, y: ny }))
                            spots.push({ x: nx, y: ny })
                    }
                    if (!entrance) continue
                    const roomLeft = REQUIRED.extension - placed.extension.length
                    const ext = spots.filter(spot => spot.x !== entrance.x || spot.y !== entrance.y).slice(0, Math.min(3, roomLeft))
                    if (!ext.length) continue
                    if (!best || entranceDist < best.dist || (entranceDist === best.dist && ext.length > best.ext.length))
                        best = { x, y, entrance, ext, dist: entranceDist }
                }
            }
            if (!best) break
            addTile(placed, "road", { x: best.x, y: best.y }, used)
            if (!used.has(key(best.entrance.x, best.entrance.y)))
                addTile(placed, "road", best.entrance, used)
            for (const tile of best.ext) addTile(placed, "extension", tile, used)
        }
    }
    for (let guard = 0; placed.extension.length < REQUIRED.extension && guard < REQUIRED.extension; guard++) {
        const blocked = extensionBlocked(placed)
        const { dist, walk } = floodFrom(terrainOpen, blocked, origins)
        let best = null
        let bestDist = 9999
        for (let y = 1; y < 49; y++) {
            for (let x = 1; x < 49; x++) {
                if (!aroundBase(x, y) || !inHub(x, y, 8) || used.has(key(x, y))) continue
                if (!spawnStaysOpen(placed, terrainOpen, { x, y })) continue
                const distance = standDistance({ x, y }, dist, walk)
                if (distance < 0 || distance >= bestDist) continue
                let held = false
                for (const [dx, dy] of STEPS) {
                    const nx = x + dx
                    const ny = y + dy
                    if (!walk(nx, ny) || dist[key(nx, ny)] < 0) continue
                    if (dist[key(nx, ny)] === 0) {
                        held = true
                        break
                    }
                    for (const [sx, sy] of STEPS) {
                        if (nx + sx === x && ny + sy === y) continue
                        const prev = dist[key(nx + sx, ny + sy)]
                        if (walk(nx + sx, ny + sy) && prev >= 0 && prev < dist[key(nx, ny)]) {
                            held = true
                            break
                        }
                    }
                    if (held) break
                }
                if (!held) continue
                best = { x, y }
                bestDist = distance
            }
        }
        if (!best) return false
        addTile(placed, "extension", best, used)
    }
    const blocked = extensionBlocked(placed)
    const storageField = floodFrom(terrainOpen, blocked, storage ? [storage] : origins)
    const spawnField = floodFrom(terrainOpen, blocked, placed.spawn && placed.spawn[0] ? [placed.spawn[0]] : origins)
    const rank = (tile: Tile) => {
        const fromStorage = standDistance(tile, storageField.dist, storageField.walk)
        if (fromStorage >= 0) return fromStorage
        const fromSpawn = standDistance(tile, spawnField.dist, spawnField.walk)
        return fromSpawn >= 0 ? fromSpawn : 9999
    }
    placed.extension.sort((a, b) => rank(a) - rank(b) || a.y - b.y || a.x - b.x)
    for (const tile of placed.extension) {
        if (standDistance(tile, storageField.dist, storageField.walk) < 0 && standDistance(tile, spawnField.dist, spawnField.walk) < 0)
            return false
    }
    return placed.extension.length >= REQUIRED.extension
}

function addTile(placed: Placed, type: string, tile: Tile, used: Set<number>) {
    used.add(key(tile.x, tile.y))
    if (!placed[type]) placed[type] = []
    placed[type].push(tile)
}

function counts(placed: Placed) {
    const result = {}
    for (const type of Object.keys(REQUIRED)) result[type] = placed[type] ? placed[type].length : 0
    return result
}

function complete(placed: Placed) {
    for (const type of Object.keys(REQUIRED)) {
        if (!placed[type] || placed[type].length < REQUIRED[type]) return false
    }
    return true
}

function sourceEdge(source: Tile, isOpen: (x: number, y: number) => boolean) {
    const seeds: Tile[] = []
    for (let y = source.y - 4; y <= source.y + 4; y++) {
        for (let x = source.x - 4; x <= source.x + 4; x++) {
            const distance = reach(source, x, y)
            if (distance >= 3 && distance <= 4 && openTile(isOpen, x, y)) seeds.push({ x, y })
        }
    }
    return seeds
}

export function planLayout(isOpen: (x: number, y: number) => boolean, sources: Tile[], controller: Tile, fixedSpawn?: Tile, mineral?: Tile | null) {
    const terrainOpen = isOpen
    const container = upgradeContainer(controller, terrainOpen)
    const reserve = reserveAround(controller, container, terrainOpen)
    const roadBlock = new Set(reserve)
    addSourceKeepout(reserve, sources, terrainOpen)
    const aroundBase = (x: number, y: number) => terrainOpen(x, y) && x >= EDGE && y >= EDGE && x <= 49 - EDGE && y <= 49 - EDGE && !reserve.has(key(x, y)) && !nearMineral(mineral, x, y)
    let lockedFull = null
    let lockedCore = null
    if (fixedSpawn) {
        const anchor = anchorForSpawn(fixedSpawn)
        const empty = new Set<number>()
        if (fits(anchor, structures, aroundBase, empty)) lockedFull = anchor
        else if (fits(anchor, core, aroundBase, empty)) lockedCore = anchor
    }
    const nearFixed = fixedSpawn && !lockedFull && !lockedCore ? (anchor: Tile) => anchorOnSpawn(anchor, fixedSpawn) : null
    const aroundTravel = (x: number, y: number) => terrainOpen(x, y) && !reserve.has(key(x, y))
    const open = aroundBase
    const dist = distanceTransform(open)
    const used = new Set<number>()
    const placed: Placed = {}
    let sourceFields: Int16Array[] = null
    let controllerField: Int16Array = null
    const travel = () => {
        if (!sourceFields) {
            sourceFields = sources.map(source => walkFrom(aroundTravel, sourceEdge(source, aroundTravel)))
            controllerField = walkFrom(aroundTravel, outsideReserve(controller, roadBlock, terrainOpen))
        }
        return { sourceFields, controllerField }
    }
    const fields = () => travel()
    let fullAnchor = lockedFull || (lockedCore ? null : bestAnchor(structures, open, used, dist, fields().sourceFields, fields().controllerField, nearFixed))
    let coreCandidate = lockedCore || (lockedFull ? null : bestAnchor(core, open, used, dist, fields().sourceFields, fields().controllerField, nearFixed))
    if (nearFixed && !fullAnchor && !coreCandidate) {
        fullAnchor = bestAnchor(structures, open, used, dist, fields().sourceFields, fields().controllerField)
        coreCandidate = bestAnchor(core, open, used, dist, fields().sourceFields, fields().controllerField)
    }
    if (fullAnchor && coreCandidate && !lockedFull && !lockedCore) {
        const fullTravel = travelCost(fullAnchor, fields().sourceFields, fields().controllerField)
        const coreTravel = travelCost(coreCandidate, fields().sourceFields, fields().controllerField)
        if (fullTravel > coreTravel + 12) fullAnchor = null
    }
    if (fullAnchor) {
        occupy(fullAnchor, structures, placed, used)
        occupy(fullAnchor, roads, placed, used)
        if (container) linkOutside(placed, used, roadBlock, reserve, container, sources, terrainOpen)
        if (!layExtensionClovers(placed, used, terrainOpen, open)) return null
        return { anchor: fullAnchor, buildings: placed, mode: "full" as const, counts: counts(placed), upgrade: container }
    }
    const coreAnchor = coreCandidate
    if (!coreAnchor) return null
    occupy(coreAnchor, core, placed, used)
    placeRoads(core, coreAnchor.x, coreAnchor.y, open, placed, used)
    if (container) linkOutside(placed, used, roadBlock, reserve, container, sources, terrainOpen)
    if (!layExtensionClovers(placed, used, terrainOpen, open)) return null
    const labBlock = placeShape(labs, placed.storage[0], open, used)
    if (labBlock && labBlock.distance <= 12) {
        for (const tile of labBlock.tiles) addTile(placed, "lab", tile, used)
        placeRoads(labs, labBlock.dx, labBlock.dy, open, placed, used)
    } else {
        const storage = placed.storage[0]
        const first = nearestOpen(storage, open, used, 48, placed, terrainOpen)
        if (!first) return null
        addTile(placed, "lab", first, used)
        for (let i = 1; i < REQUIRED.lab; i++) {
            const tile = nearestOpen(placed.lab[0], open, used, 48, placed, terrainOpen)
            if (!tile) return null
            addTile(placed, "lab", tile, used)
        }
    }
    const towerBlock = placeShape(towers, placed.storage[0], open, used)
    if (towerBlock && towerBlock.distance <= 12) {
        for (const tile of towerBlock.tiles) addTile(placed, "tower", tile, used)
        placeRoads(towers, towerBlock.dx, towerBlock.dy, open, placed, used)
    } else {
        for (let i = 0; i < REQUIRED.tower; i++) {
            const tile = nearestOpen(placed.storage[0], open, used, 48, placed, terrainOpen)
            if (!tile) return null
            addTile(placed, "tower", tile, used)
        }
    }
    if (!complete(placed)) return null
    return { anchor: coreAnchor, buildings: placed, mode: "stamps" as const, counts: counts(placed), upgrade: container }
}

export function planRoom(
    terrain: { get(x: number, y: number): number },
    controller: Tile,
    sources: Tile[],
    mineral: Tile | null,
    fixedSpawn?: Tile
) {
    return planLayout(
        (x, y) => x > 0 && y > 0 && x < 49 && y < 49 && (terrain.get(x, y) & 1) === 0,
        sources,
        controller,
        fixedSpawn,
        mineral
    )
}
