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
const extensions = pieces.filter(piece => piece.type === "extension" && !bySpawn(piece))
const roads = pieces.filter(piece => piece.type === "road")
const structures = pieces.filter(piece => piece.type !== "road")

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

function bestAnchor(group: Piece[], isOpen: (x: number, y: number) => boolean, used: Set<number>, openDist: Uint16Array, sourceFields: Int16Array[], controllerField: Int16Array) {
    let best = null
    let bestScore = -Infinity
    for (let y = 1; y < 49; y++) {
        for (let x = 1; x < 49; x++) {
            const anchor = { x, y }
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

function nearestOpen(origin: Tile, isOpen: (x: number, y: number) => boolean, used: Set<number>, limit: number) {
    let best = null
    let bestDistance = Infinity
    for (let y = 1; y < 49; y++) {
        for (let x = 1; x < 49; x++) {
            if (!openTile(isOpen, x, y) || used.has(key(x, y))) continue
            const distance = Math.max(Math.abs(x - origin.x), Math.abs(y - origin.y))
            if (distance > limit || distance >= bestDistance) continue
            best = { x, y }
            bestDistance = distance
        }
    }
    return best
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

export function planLayout(isOpen: (x: number, y: number) => boolean, sources: Tile[], controller: Tile, fixedSpawn?: Tile) {
    let open = isOpen
    let lockedFull = null
    let lockedCore = null
    if (fixedSpawn) {
        const anchor = anchorForSpawn(fixedSpawn)
        const empty = new Set<number>()
        if (fits(anchor, structures, isOpen, empty)) lockedFull = anchor
        else if (fits(anchor, core, isOpen, empty)) lockedCore = anchor
        else open = (x, y) => isOpen(x, y) && Math.max(Math.abs(x - fixedSpawn.x), Math.abs(y - fixedSpawn.y)) > 1
    }
    const terrainOpen = open
    open = (x, y) => terrainOpen(x, y) && x >= 4 && y >= 4 && x <= 45 && y <= 45
    const dist = distanceTransform(open)
    const used = new Set<number>()
    const placed: Placed = {}
    let sourceFields: Int16Array[] = null
    let controllerField: Int16Array = null
    const travel = () => {
        if (!sourceFields) {
            sourceFields = sources.map(source => walkDistance(open, source))
            controllerField = walkDistance(open, controller)
        }
        return { sourceFields, controllerField }
    }
    const fields = () => travel()
    let fullAnchor = lockedFull || (lockedCore ? null : bestAnchor(structures, open, used, dist, fields().sourceFields, fields().controllerField))
    const coreCandidate = lockedCore || (lockedFull ? null : bestAnchor(core, open, used, dist, fields().sourceFields, fields().controllerField))
    if (fullAnchor && coreCandidate && !lockedFull && !lockedCore) {
        const fullTravel = travelCost(fullAnchor, fields().sourceFields, fields().controllerField)
        const coreTravel = travelCost(coreCandidate, fields().sourceFields, fields().controllerField)
        if (fullTravel > coreTravel + 12) fullAnchor = null
    }
    if (fullAnchor) {
        occupy(fullAnchor, structures, placed, used)
        occupy(fullAnchor, roads, placed, used)
        return { anchor: fullAnchor, buildings: placed, mode: "full" as const, counts: counts(placed) }
    }
    const coreAnchor = coreCandidate
    if (!coreAnchor) return null
    occupy(coreAnchor, core, placed, used)
    placeRoads(core, coreAnchor.x, coreAnchor.y, open, placed, used)
    const extensionBlock = placeShape(extensions, placed.storage[0], open, used)
    if (extensionBlock && extensionBlock.distance <= 12) {
        for (const tile of extensionBlock.tiles) addTile(placed, "extension", tile, used)
        placeRoads(extensions, extensionBlock.dx, extensionBlock.dy, open, placed, used)
    } else {
        const storage = placed.storage[0]
        for (let i = placed.extension.length; i < REQUIRED.extension; i++) {
            const tile = nearestOpen(storage, open, used, 48)
            if (!tile) return null
            addTile(placed, "extension", tile, used)
        }
    }
    const labBlock = placeShape(labs, placed.storage[0], open, used)
    if (labBlock && labBlock.distance <= 12) {
        for (const tile of labBlock.tiles) addTile(placed, "lab", tile, used)
        placeRoads(labs, labBlock.dx, labBlock.dy, open, placed, used)
    } else {
        const storage = placed.storage[0]
        const first = nearestOpen(storage, open, used, 48)
        if (!first) return null
        addTile(placed, "lab", first, used)
        for (let i = 1; i < REQUIRED.lab; i++) {
            const tile = nearestOpen(placed.lab[0], open, used, 48)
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
            const tile = nearestOpen(placed.storage[0], open, used, 48)
            if (!tile) return null
            addTile(placed, "tower", tile, used)
        }
    }
    if (!complete(placed)) return null
    return { anchor: coreAnchor, buildings: placed, mode: "stamps" as const, counts: counts(placed) }
}

export function planRoom(
    terrain: { get(x: number, y: number): number },
    controller: Tile,
    sources: Tile[],
    mineral: Tile | null,
    fixedSpawn?: Tile
) {
    void mineral
    return planLayout(
        (x, y) => x > 0 && y > 0 && x < 49 && y < 49 && (terrain.get(x, y) & 1) === 0,
        sources,
        controller,
        fixedSpawn
    )
}
