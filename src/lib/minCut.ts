const UNWALKABLE = -10
const NORMAL = 0
const PROTECTED = 10
const CANNOT_BUILD = 20
const EXIT = 30
const RANGE_PADDING = 3
const SOURCE = 2 * 50 * 50
const SINK = SOURCE + 1
const AROUND = [[0, -1], [-1, -1], [-1, 0], [-1, 1], [0, 1], [1, 1], [1, 0], [1, -1]]

interface Edge {
    capacity: number
    flow: number
    resEdge: number
    to: number
}

interface Rect {
    x1: number
    y1: number
    x2: number
    y2: number
}

class Graph {
    totalVertices: number
    level: number[]
    edges: Edge[][]

    constructor(totalVertices: number) {
        this.totalVertices = totalVertices
        this.level = Array(totalVertices)
        this.edges = Array(totalVertices).fill(0).map(() => [])
    }

    newEdge(from: number, to: number, capacity: number) {
        this.edges[from].push({ to, resEdge: this.edges[to].length, capacity, flow: 0 })
        this.edges[to].push({ to: from, resEdge: this.edges[from].length - 1, capacity: 0, flow: 0 })
    }

    createLevelGraph(from: number, to: number) {
        this.level.fill(-1)
        this.level[from] = 0
        const queue = [from]
        while (queue.length) {
            const current = queue.shift()
            for (const edge of this.edges[current]) {
                if (this.level[edge.to] < 0 && edge.flow < edge.capacity) {
                    this.level[edge.to] = this.level[current] + 1
                    queue.push(edge.to)
                }
            }
        }
        return this.level[to] >= 0
    }

    calcFlow(start: number, end: number, targetFlow: number, count: number[]) {
        if (start === end) return targetFlow
        while (count[start] < this.edges[start].length) {
            const edge = this.edges[start][count[start]]
            if (this.level[edge.to] === this.level[start] + 1 && edge.flow < edge.capacity) {
                const flow = this.calcFlow(edge.to, end, Math.min(targetFlow, edge.capacity - edge.flow), count)
                if (flow > 0) {
                    edge.flow += flow
                    this.edges[edge.to][edge.resEdge].flow -= flow
                    return flow
                }
            }
            count[start]++
        }
        return 0
    }

    calcMinCut(source: number, sink: number) {
        const started = Game.cpu.getUsed()
        let total = 0
        while (this.createLevelGraph(source, sink)) {
            if(Game.cpu.getUsed() - started > 80) return -1
            const count = Array(this.totalVertices + 1).fill(0)
            let flow = 0
            do {
                if(Game.cpu.getUsed() - started > 80) return -1
                flow = this.calcFlow(source, sink, Number.MAX_VALUE, count)
                total += flow
            } while (flow)
        }
        return total
    }

    getMinCut(from: number) {
        const blocked = []
        this.level.fill(-1)
        this.level[from] = 1
        const queue = [from]
        while (queue.length) {
            const current = queue.shift()
            for (const edge of this.edges[current]) {
                if (edge.flow < edge.capacity && this.level[edge.to] < 1) {
                    this.level[edge.to] = 1
                    queue.push(edge.to)
                }
                if (edge.flow === edge.capacity && edge.capacity > 0) {
                    blocked.push({ to: edge.to, from: current })
                }
            }
        }
        const cut = []
        for (const edge of blocked) {
            if (this.level[edge.to] === -1) cut.push(edge.from)
        }
        return cut
    }
}

function terrainMap(roomName: string) {
    const room = Array(50).fill(0).map(() => Array(50).fill(NORMAL))
    const terrain = Game.map.getRoomTerrain(roomName)
    for (let x = 0; x < 50; x++) {
        for (let y = 0; y < 50; y++) {
            if (terrain.get(x, y) === TERRAIN_MASK_WALL) room[x][y] = UNWALKABLE
            else if (x === 0 || y === 0 || x === 49 || y === 49) room[x][y] = EXIT
        }
    }
    for (let y = 1; y <= 48; y++) {
        if (room[0][y] === EXIT) blockInward(room, 1, y)
        if (room[49][y] === EXIT) blockInward(room, 48, y)
    }
    for (let x = 1; x <= 48; x++) {
        if (room[x][0] === EXIT) blockInward(room, x, 1)
        if (room[x][49] === EXIT) blockInward(room, x, 48)
    }
    return room
}

function blockInward(room: number[][], x: number, y: number) {
    for (const [dx, dy] of [[-1, 0], [0, 0], [1, 0], [0, -1], [0, 1]]) {
        const nx = x + dx
        const ny = y + dy
        if (nx < 1 || ny < 1 || nx > 48 || ny > 48) continue
        if (room[nx][ny] === NORMAL) room[nx][ny] = CANNOT_BUILD
    }
}

function protect(room: number[][], rect: Rect) {
    for (let x = rect.x1; x <= rect.x2; x++) {
        for (let y = rect.y1; y <= rect.y2; y++) {
            if (x === rect.x1 || x === rect.x2 || y === rect.y1 || y === rect.y2) {
                if (room[x][y] === NORMAL) room[x][y] = PROTECTED
            } else {
                room[x][y] = UNWALKABLE
            }
        }
    }
}

function weightToward(room: number[][], rect: Rect) {
    const xmin = Math.max(rect.x1 - RANGE_PADDING, 0)
    const xmax = Math.min(rect.x2 + RANGE_PADDING, 49)
    const ymin = Math.max(rect.y1 - RANGE_PADDING, 0)
    const ymax = Math.min(rect.y2 + RANGE_PADDING, 49)
    for (let x = xmin; x <= xmax; x++) {
        for (let y = ymin; y <= ymax; y++) {
            if (room[x][y] < NORMAL || room[x][y] >= PROTECTED) continue
            const range = Math.max(rect.x1 - x, x - rect.x2, rect.y1 - y, y - rect.y2, 0)
            room[x][y] = Math.max(room[x][y], NORMAL + (RANGE_PADDING - range))
        }
    }
}

function buildGraph(roomName: string, rects: Rect[]) {
    const room = terrainMap(roomName)
    for (const rect of rects) {
        if (rect.x1 >= rect.x2 || rect.y1 >= rect.y2) return null
        protect(room, rect)
        weightToward(room, rect)
    }
    const graph = new Graph(SINK + 1)
    for (let x = 1; x < 49; x++) {
        for (let y = 1; y < 49; y++) {
            const top = y * 50 + x
            const bot = top + 2500
            const tile = room[x][y]
            if (tile >= NORMAL && tile <= PROTECTED) {
                const capacity = tile === PROTECTED ? 10 - RANGE_PADDING : 10 - tile
                graph.newEdge(top, bot, capacity)
                if (tile === PROTECTED) graph.newEdge(SOURCE, top, Number.MAX_VALUE)
                for (const [dx, dy] of AROUND) {
                    const nx = x + dx
                    const ny = y + dy
                    const next = room[nx][ny]
                    if ((next >= NORMAL && next < PROTECTED) || next === CANNOT_BUILD) {
                        graph.newEdge(bot, ny * 50 + nx, Number.MAX_VALUE)
                    }
                }
            } else if (tile === CANNOT_BUILD) {
                graph.newEdge(top, SINK, Number.MAX_VALUE)
            }
        }
    }
    return graph
}

export function rectAround(x: number, y: number, pad: number): Rect {
    const cx = Math.round(x)
    const cy = Math.round(y)
    return {
        x1: Math.max(1, cx - pad),
        y1: Math.max(1, cy - pad),
        x2: Math.min(48, cx + pad),
        y2: Math.min(48, cy + pad),
    }
}

export function getCutTiles(roomName: string, rects: Rect[]) {
    const graph = buildGraph(roomName, rects)
    if (!graph || graph.calcMinCut(SOURCE, SINK) <= 0) return []
    const tiles = []
    for (const vertex of graph.getMinCut(SOURCE)) {
        tiles.push({ x: vertex % 50, y: Math.floor(vertex / 50) })
    }
    return tiles
}
