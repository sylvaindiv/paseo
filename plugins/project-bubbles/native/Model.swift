import Foundation
import Combine

enum BubbleTint: String, Codable, CaseIterable {
    case red, orange, green, teal, blue, purple, pink, slate
    case burgundy, coral, apricot, gold, lemon, olive, forest, mint
    case aqua, sky, indigo, navy, lavender, fuchsia, plum, steel

    var style: (title: String, hex: UInt32) {
        switch self {
        case .red: ("Rouge", 0xBA3D4A)
        case .orange: ("Orange", 0xB85E21)
        case .green: ("Vert", 0x407D47)
        case .teal: ("Turquoise", 0x1F7D75)
        case .blue: ("Bleu", 0x406EC4)
        case .purple: ("Violet", 0x7852B8)
        case .pink: ("Rose", 0xAD4F85)
        case .slate: ("Gris", 0x526178)
        case .burgundy: ("Bordeaux", 0x7B2444)
        case .coral: ("Corail", 0xEE796A)
        case .apricot: ("Abricot", 0xF5A879)
        case .gold: ("Or", 0xDFAB3A)
        case .lemon: ("Citron", 0xF5DF7A)
        case .olive: ("Olive", 0x677432)
        case .forest: ("Forêt", 0x275947)
        case .mint: ("Menthe", 0x8FD6B5)
        case .aqua: ("Aqua", 0x61C5D1)
        case .sky: ("Ciel", 0x88BCF8)
        case .indigo: ("Indigo", 0x4D4DB4)
        case .navy: ("Marine", 0x293960)
        case .lavender: ("Lavande", 0xB6A1E3)
        case .fuchsia: ("Fuchsia", 0xC54095)
        case .plum: ("Prune", 0x673C72)
        case .steel: ("Acier", 0x8EA0AF)
        }
    }

    var rgb: (Double, Double, Double) {
        let hex = style.hex
        return (Double(hex >> 16) / 255, Double((hex >> 8) & 255) / 255, Double(hex & 255) / 255)
    }
}

struct RailPosition: Codable, Equatable {
    let point: CGPoint
    let docked: Bool

    static let margin: CGFloat = 10
    static let snapDistance: CGFloat = 48

    static func frame(size: CGSize, in area: CGRect, position: RailPosition?) -> CGRect {
        let left = area.minX + margin
        let bottom = area.minY + margin
        let right = area.maxX - margin
        let top = area.maxY - margin
        guard let position, !position.docked else {
            return CGRect(x: right - size.width, y: bottom, width: size.width, height: size.height)
        }
        let x = max(left, min(position.point.x, right - size.width))
        let y = max(bottom, min(position.point.y - size.height, top - size.height))
        return CGRect(x: x, y: y, width: size.width, height: size.height)
    }

    static func dropped(frame: CGRect, in area: CGRect) -> RailPosition {
        if area.maxX - margin - frame.maxX <= snapDistance &&
           frame.minY - area.minY - margin <= snapDistance {
            return RailPosition(point: CGPoint(x: area.maxX - margin, y: area.minY + margin), docked: true)
        }
        return RailPosition(point: CGPoint(x: frame.minX, y: frame.maxY), docked: false)
    }
}

enum RailDrag {
    case start, move, finish
}

struct Conversation: Codable, Identifiable {
    enum State: String, Codable { case waiting, running, paused }
    let id: String
    let title: String
    let state: State
}

struct Project: Codable, Identifiable {
    struct Asset: Codable {
        var emoji: String? = nil
        var data: Data? = nil
    }

    let id: String
    let name: String
    let conversations: [Conversation]
    var asset: Asset? = nil

    var waiting: Int { conversations.filter { $0.state == .waiting }.count }
    var isRunning: Bool { conversations.contains { $0.state == .running } }
    var initials: String {
        let letters = name.split { !$0.isLetter && !$0.isNumber }
        if letters.count == 1 { return String(letters[0].prefix(2)).uppercased() }
        return letters.prefix(2).compactMap(\.first).map(String.init).joined().uppercased()
    }
    var colorIndex: Int { id.utf8.reduce(0) { ($0 + Int($1)) % 6 } }
}

struct Snapshot: Codable {
    let projects: [Project]
    let online: Bool
    let partial: Bool
}
struct BubbleRequest: Codable, Equatable {
    let key: String
    let projectId: String
    let agentId: String
}

struct Message: Decodable {
    let snapshot: Snapshot?
    let requests: [BubbleRequest]?
    let extra: [Project]?
    let collapse: Bool?
    let showHidden: Bool?
}

struct ConversationRow: Identifiable {
    let project: Project
    let conversation: Conversation
    var id: String { conversation.id }
}

final class BubbleModel: ObservableObject {
    enum Drawer { case hidden }
    private struct Preferences: Codable {
        var hidden: Set<String> = []
        var tints: [String: BubbleTint]?
        var railPosition: RailPosition?
    }

    @Published private(set) var snapshot = Snapshot(projects: [], online: true, partial: false)
    @Published private(set) var hidden: Set<String> = []
    @Published private(set) var selectedProject: String?
    @Published private(set) var closingSideProject: Project?
    private(set) var animatesSideEntrance = false
    @Published private(set) var sideCardOffset: CGFloat = 0
    @Published private(set) var sideColorsOpen = false
    @Published private(set) var railPosition: RailPosition?
    @Published private(set) var tints: [String: BubbleTint] = [:]
    @Published private(set) var requestProject: String?
    @Published private(set) var requests: [BubbleRequest] = []
    private var extra: [Project] = []
    @Published var drawer: Drawer?

    private var railDragging = false
    private var hoveredBubble: String?
    private var cardHovered = false
    private var closeHover: DispatchWorkItem?

    private let preferences: URL?
    private let openConversation: (String) -> Void

    init(preferences: URL?, openConversation: @escaping (String) -> Void) {
        self.preferences = preferences
        self.openConversation = openConversation
        if let preferences, let data = try? Data(contentsOf: preferences),
           let saved = try? JSONDecoder().decode(Preferences.self, from: data) {
            hidden = saved.hidden
            tints = saved.tints ?? [:]
            railPosition = saved.railPosition
        }
    }

    var rows: [ConversationRow] {
        snapshot.projects.flatMap { project in
            project.conversations.map { ConversationRow(project: project, conversation: $0) }
        }
    }
    var projects: [Project] {
        let visible = snapshot.projects.filter { project in
            requestCount(for: project.id) > 0 || project.conversations.contains { !hidden.contains($0.id) }
        }
        let ids = Set(visible.map(\.id))
        return visible + extra.filter { !ids.contains($0.id) && requestCount(for: $0.id) > 0 }
    }
    var sideProject: Project? {
        guard requestProject == nil, drawer == nil, let selectedProject else { return nil }
        return projects.first { $0.id == selectedProject }
    }

    var waiting: [ConversationRow] { rows.filter { $0.conversation.state == .waiting } }
    var hiddenRows: [ConversationRow] { rows.filter { hidden.contains($0.id) } }

    func visible(_ project: Project) -> [Conversation] {
        project.conversations.filter { !hidden.contains($0.id) }
    }

    func apply(_ value: Snapshot) {
        var next = hidden
        for project in value.projects {
            for item in project.conversations where item.state != .paused { next.remove(item.id) }
        }
        if next != hidden {
            hidden = next
            save()
        }
        snapshot = value
    }

    func requestCount(for projectId: String) -> Int {
        requests.filter { $0.projectId == projectId }.count
    }

    func applyRequests(_ value: [BubbleRequest], extra: [Project]) {
        let previous = Set(requests.map(\.key))
        let arrived = value.first { !previous.contains($0.key) }
        self.extra = extra
        requests = value
        if let requestProject, requestCount(for: requestProject) == 0 { collapseRequest() }
        if requestProject == nil, let arrived { showRequest(arrived.projectId) }
    }

    func showRequest(_ projectId: String) {
        guard requestCount(for: projectId) > 0 else { return }
        clearSideHover()
        drawer = nil
        requestProject = projectId
    }

    func collapseRequest() {
        requestProject = nil
    }

    func toggleDrawer(_ next: Drawer) {
        collapseRequest()
        clearSideHover()
        drawer = drawer == next ? nil : next
    }

    func showSideProject(_ id: String, offset: CGFloat, animated: Bool = false) {
        closeHover?.cancel()
        animatesSideEntrance = animated
        if selectedProject != id && closingSideProject?.id != id {
            cardHovered = false
            sideColorsOpen = false
        }
        if drawer != nil { drawer = nil }
        if sideCardOffset != offset { sideCardOffset = offset }
        if selectedProject != id { selectedProject = id }
        if closingSideProject != nil { closingSideProject = nil }
    }

    func sideBubbleHover(_ id: String, inside: Bool, offset: CGFloat) {
        guard !railDragging, requestProject == nil else { return }
        if inside {
            hoveredBubble = id
            showSideProject(id, offset: offset, animated: true)
        } else if hoveredBubble == id {
            hoveredBubble = nil
            scheduleSideClose()
        }
    }

    func sideCardHover(_ inside: Bool) {
        if inside, let project = closingSideProject {
            showSideProject(project.id, offset: sideCardOffset, animated: true)
        }
        cardHovered = inside
        if inside { closeHover?.cancel() }
        else { scheduleSideClose() }
    }

    private func scheduleSideClose() {
        guard selectedProject != nil, hoveredBubble == nil, !cardHovered else { return }
        closeHover?.cancel()
        let close = DispatchWorkItem { [weak self] in self?.clearSideHover(animated: true) }
        closeHover = close
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.25, execute: close)
    }

    private func clearSideHover(animated: Bool = false) {
        closingSideProject = animated ? sideProject : nil
        closeHover?.cancel()
        closeHover = nil
        hoveredBubble = nil
        cardHovered = false
        selectedProject = nil
        if closingSideProject == nil { sideColorsOpen = false }
    }

    func finishSideClose() {
        guard closingSideProject != nil else { return }
        closingSideProject = nil
        sideColorsOpen = false
    }

    func beginRailDrag() {
        railDragging = true
        clearSideHover()
        drawer = nil
    }

    func finishRailDrag(at position: RailPosition) {
        railDragging = false
        railPosition = position
        save()
    }

    func toggleSideColors() { sideColorsOpen.toggle() }

    func setTint(_ tint: BubbleTint?, for project: Project) {
        tints[project.id] = tint
        save()
    }

    func hide(_ item: Conversation) {
        guard rows.contains(where: { $0.id == item.id && $0.conversation.state == .paused }) else { return }
        hidden.insert(item.id)
        save()
    }

    func restore(_ item: Conversation) {
        hidden.remove(item.id)
        save()
    }

    func open(_ item: Conversation) {
        guard rows.contains(where: { $0.id == item.id && !hidden.contains($0.id) }) else { return }
        openConversation(item.id)
    }

    private func save() {
        guard let preferences else { return }
        do {
            let data = try JSONEncoder().encode(Preferences(hidden: hidden, tints: tints, railPosition: railPosition))
            try data.write(to: preferences, options: .atomic)
        } catch {
            FileHandle.standardError.write(Data("Impossible d’enregistrer les bulles.\n".utf8))
        }
    }
}
