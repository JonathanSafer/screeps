const TILES = 2500

function at(x: number, y: number) {
    return y * 50 + x
}

export function distanceTransform(isOpen: (x: number, y: number) => boolean) {
    const dist = new Uint16Array(TILES)
    for (let y = 0; y < 50; y++) {
        for (let x = 0; x < 50; x++) {
            if (!isOpen(x, y)) continue
            let best = 254
            if (y > 0) {
                best = Math.min(best, dist[at(x, y - 1)])
                if (x > 0) best = Math.min(best, dist[at(x - 1, y - 1)])
                if (x < 49) best = Math.min(best, dist[at(x + 1, y - 1)])
            }
            if (x > 0) best = Math.min(best, dist[at(x - 1, y)])
            dist[at(x, y)] = best + 1
        }
    }
    for (let y = 49; y >= 0; y--) {
        for (let x = 49; x >= 0; x--) {
            const index = at(x, y)
            if (!dist[index]) continue
            let best = dist[index]
            if (x < 49) best = Math.min(best, dist[at(x + 1, y)] + 1)
            if (y < 49) {
                best = Math.min(best, dist[at(x, y + 1)] + 1)
                if (x > 0) best = Math.min(best, dist[at(x - 1, y + 1)] + 1)
                if (x < 49) best = Math.min(best, dist[at(x + 1, y + 1)] + 1)
            }
            dist[index] = best
        }
    }
    return dist
}

export function roomDistanceTransform(roomName: string) {
    const terrain = Game.map.getRoomTerrain(roomName)
    return distanceTransform((x, y) => {
        if (x === 0 || y === 0 || x === 49 || y === 49) return false
        return !(terrain.get(x, y) & TERRAIN_MASK_WALL)
    })
}
