import AppKit
import Combine
import SwiftUI

struct SideCardLayout {
    static let paletteColumns = 9
    static let transitionInset: CGFloat = 4
    static let workspaceHeadingHeight: CGFloat = 24

    static func width(in screen: CGSize, groups: [WorkspaceConversations] = []) -> CGFloat {
        let showsReply = groups.contains { $0.visibleConversations.contains { $0.replyPreview != nil } }
        return min(max(270, screen.width - 44) - 82, showsReply ? 640 : 480)
    }

    static func rowHeight(for item: Conversation, isAlert: Bool = false) -> CGFloat {
        if isAlert { return item.replyPreview == nil ? 46 : 108 }
        return item.replyPreview == nil ? 36 : 76
    }

    static func rowsHeight(groups: [WorkspaceConversations], screen: CGSize, showsTints: Bool, isAlert: Bool) -> CGFloat {
        let contentHeight = groups.reduce(CGFloat.zero) { height, group in
            let rows = group.visibleConversations.reduce(CGFloat.zero) { $0 + rowHeight(for: $1, isAlert: isAlert) + 4 }
            return height + rows + (group.name == nil ? 0 : workspaceHeadingHeight + 4)
        }
        return max(0, min(max(100, screen.height - 44) - (showsTints ? 189 : 105), contentHeight))
    }

    static func size(groups: [WorkspaceConversations], screen: CGSize, showsTints: Bool, isAlert: Bool) -> CGSize {
        let paletteRows = (BubbleTint.allCases.count + 2 + paletteColumns - 1) / paletteColumns
        let paletteHeight = showsTints ? CGFloat(paletteRows * 28 + (paletteRows - 1) * 4 + 8) : 0
        return CGSize(width: width(in: screen, groups: groups) + 2 * transitionInset,
                      height: 58 + paletteHeight + rowsHeight(groups: groups, screen: screen, showsTints: showsTints, isAlert: isAlert))
    }
}

struct BubbleAnchor: Equatable {
    let projectId: String
    let frame: CGRect
    let offset: CGFloat
}

private struct ActiveBubble: PreferenceKey {
    static let defaultValue: BubbleAnchor? = nil
    static func reduce(value: inout BubbleAnchor?, nextValue: () -> BubbleAnchor?) {
        value = nextValue() ?? value
    }
}

struct BubbleView: View {
    @ObservedObject var model: BubbleModel
    let screenSize: CGSize
    var isSidePopover = false
    var sideProjectID: String?
    var onActiveBubble: ((BubbleAnchor?) -> Void)?
    var onRailDrag: ((RailDrag, CGPoint) -> Void)?
    var onCustomTint: ((Project) -> Void)?
    var onToggleWorkspace: ((String) -> Void)?
    @State private var hoveredConversationId: String? = nil

    private let palette: [Color] = [
        Color(red: 0.39, green: 0.36, blue: 0.81), Color(red: 0.11, green: 0.49, blue: 0.44),
        Color(red: 0.61, green: 0.27, blue: 0.39), Color(red: 0.27, green: 0.42, blue: 0.70),
        Color(red: 0.52, green: 0.35, blue: 0.17), Color(red: 0.33, green: 0.37, blue: 0.52),
    ]
    private let amber = Color(red: 1, green: 0.73, blue: 0.39)
    private let ink = Color(red: 0.10, green: 0.12, blue: 0.16)

    private var drawerRows: [ConversationRow] { model.hiddenRows }
    private var maxHeight: CGFloat { max(100, screenSize.height - 44) }

    var body: some View {
        VStack(alignment: .trailing, spacing: 7) {
            if isSidePopover {
                sidePopover
            } else {
                side
            }
        }
        .padding(isSidePopover ? 0 : 9)
        .padding(.horizontal, isSidePopover ? SideCardLayout.transitionInset : 0)
        .fixedSize()
        .foregroundStyle(.white)
        .environment(\.colorScheme, .dark)
    }

    private var side: some View {
        let projects = model.railProjects
        let status = connectionStatus
        let accessoryHeight: CGFloat = status != nil ? 36 : 0
        let bubbleSize: CGFloat = 38 * 1.3
        let rowSize = bubbleSize + 6
        let gripHeight: CGFloat = onRailDrag != nil && !projects.isEmpty ? 21 : 0
        let railHeight = min(maxHeight - accessoryHeight - gripHeight, CGFloat(projects.count) * (rowSize + 5) + 5)
        return VStack(spacing: 4) {
            if let onRailDrag, !projects.isEmpty {
                RailGripLabel(height: gripHeight - 4, onDrag: onRailDrag)
            }
            if let status {
                Image(systemName: "exclamationmark.circle.fill")
                    .foregroundStyle(amber)
                    .help(status).accessibilityLabel(status)
                    .frame(height: 32)
            }
            if !projects.isEmpty {
                ScrollViewReader { proxy in
                    ScrollView {
                        VStack(spacing: 5) {
                            ForEach(projects) { project in
                                GeometryReader { geometry in
                                    let row = geometry.frame(in: .named("project-rail"))
                                    let offset = model.railPosition?.docked == false
                                        ? max(0, row.minY) + gripHeight + accessoryHeight
                                        : max(0, railHeight - row.maxY)
                                    Button {
                                        model.openProject(project)
                                    } label: {
                                        identity(project, size: bubbleSize, showBadge: true, tint: model.tints[project.id])
                                            .padding(3)
                                            .overlay {
                                                if (model.requestProject ?? model.selectedProject) == project.id {
                                                    RoundedRectangle(cornerRadius: 13)
                                                        .strokeBorder(.white.opacity(0.7), lineWidth: 1.5)
                                                }
                                            }
                                            .contentShape(Rectangle())
                                    }
                                    .buttonStyle(.plain)
                                    .accessibilityLabel("\(project.name), \(waiting(project)) en attente")
                                    .accessibilityValue(project.isRunning ? "Agent en cours" : "")
                                    .accessibilityHint("Ouvrir la dernière conversation")
                                    .overlay {
                                        if let onRailDrag {
                                            RailGrip(onDrag: onRailDrag, onClick: { model.openProject(project) })
                                        }
                                    }
                                    .background {
                                        HoverRegion { inside in
                                            model.sideBubbleHover(project.id, inside: inside, offset: offset)
                                        }
                                    }
                                    .preference(key: ActiveBubble.self, value: model.anchoredProject == project.id
                                                ? BubbleAnchor(projectId: project.id, frame: geometry.frame(in: .global),
                                                               offset: offset) : nil)
                                }.frame(width: rowSize, height: rowSize).id(project.id)
                            }
                        }.padding(5)
                    }
                    .scrollIndicators(.hidden)
                    .frame(width: rowSize + 12, height: railHeight)
                    .coordinateSpace(name: "project-rail")
                    .onReceive(model.$requestProject.combineLatest(model.$activityProject)
                        .map { request, activity in request ?? activity?.id }.removeDuplicates()) { id in
                        if let id { DispatchQueue.main.async { proxy.scrollTo(id) } }
                    }
                    .onPreferenceChange(ActiveBubble.self) { onActiveBubble?($0) }
                }
            }
        }
    }

    @ViewBuilder private var sidePopover: some View {
        if model.drawer == .hidden {
            drawer(width: SideCardLayout.width(in: screenSize))
        } else if let project = model.projects.first(where: { $0.id == sideProjectID }) ?? model.closingSideProject {
            projectCard(project, groups: model.visibleWorkspaces(project), allowsTint: true)
                .background { HoverRegion(onChange: model.sideCardHover) }
        }
    }

    private var connectionStatus: String? {
        if !model.snapshot.online { return "Paseo indisponible" }
        if model.snapshot.partial { return "Affichage de Paseo indisponible" }
        return nil
    }

    private func waiting(_ project: Project) -> Int {
        let count = model.requestCount(for: project.id)
        return count > 0 ? count : project.waiting
    }

    private func projectCard(_ project: Project, groups: [WorkspaceConversations], allowsTint: Bool) -> some View {
        let isAlert = model.isActivityAlert(for: project.id)
        let width = SideCardLayout.width(in: screenSize, groups: groups)
        let showsTints = allowsTint && model.sideColorsOpen
        let rowsHeight = SideCardLayout.rowsHeight(groups: groups, screen: screenSize, showsTints: showsTints, isAlert: isAlert)
        return VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                if allowsTint {
                    Button(action: model.toggleSideColors) {
                        identity(project, size: 30, tint: model.tints[project.id])
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .help("Couleur de la bulle")
                    .accessibilityLabel("Couleur de la bulle")
                } else {
                    identity(project, size: 30)
                }
                Text(project.name).font(.system(size: isAlert ? 24 : 20, weight: .bold)).lineLimit(1)
                Spacer(minLength: 4)
                if waiting(project) > 0 { badge(waiting(project)) }
            }
            if showsTints { tintPicker(for: project) }
            ScrollView {
                VStack(alignment: .leading, spacing: 4) {
                    ForEach(groups) { group in
                        VStack(alignment: .leading, spacing: 4) {
                            if let id = group.id, let name = group.name {
                                Button {
                                    onToggleWorkspace?(id)
                                } label: {
                                    HStack(spacing: 5) {
                                        Image(systemName: group.isCollapsed ? "chevron.right" : "chevron.down")
                                            .font(.system(size: 10, weight: .semibold))
                                            .frame(width: 10)
                                            .accessibilityHidden(true)
                                        Text(name).font(.system(size: 16, weight: .semibold)).lineLimit(1)
                                    }
                                    .foregroundStyle(.white.opacity(0.72))
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .frame(height: SideCardLayout.workspaceHeadingHeight)
                                    .padding(.horizontal, 7)
                                    .contentShape(Rectangle())
                                }
                                .buttonStyle(.plain)
                                .accessibilityValue(group.isCollapsed ? "Replié" : "Déplié")
                                .accessibilityAddTraits(.isHeader)
                            }
                            ForEach(group.visibleConversations) { item in conversationRow(item, isAlert: isAlert) }
                        }
                    }
                }
            }
            .scrollIndicators(.hidden)
            .frame(height: rowsHeight)
        }
        .padding(10)
        .frame(width: width)
        .background { surface(15) }
    }

    private func tintPicker(for project: Project) -> some View {
        LazyVGrid(columns: Array(repeating: GridItem(.fixed(25), spacing: 4), count: SideCardLayout.paletteColumns),
                  alignment: .leading, spacing: 4) {
            iconButton("arrow.uturn.backward", label: "Couleur par défaut", selected: model.tints[project.id] == nil) {
                model.setTint(nil, for: project.id)
            }
            iconButton("paintpalette", label: "Couleur personnalisée") {
                onCustomTint?(project)
            }
            ForEach(BubbleTint.allCases, id: \.self) { tint in
                Button {
                    model.setTint(.preset(tint), for: project.id)
                } label: {
                    Circle().fill(tintColor(.preset(tint)))
                        .frame(width: 19, height: 19)
                        .padding(2)
                        .frame(width: 25, height: 28)
                        .overlay {
                            if model.tints[project.id] == .preset(tint) {
                                Circle().strokeBorder(.white, lineWidth: 1.5).frame(width: 23, height: 23)
                            }
                        }
                }
                .buttonStyle(.plain)
                .help(tint.style.title).accessibilityLabel(tint.style.title)
            }
        }
    }

    private func tintColor(_ tint: ProjectTint) -> Color {
        let (red, green, blue) = tint.rgb
        return Color(red: red, green: green, blue: blue)
    }

    private func tintTextColor(_ tint: ProjectTint?) -> Color {
        guard let tint else { return .white }
        let (red, green, blue) = tint.rgb
        return red * 0.21 + green * 0.72 + blue * 0.07 > 0.63 ? ink : .white
    }

    private func drawer(width: CGFloat) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text("Masquées")
                    .font(.system(size: 13, weight: .bold)).padding(3)
                Spacer()
                iconButton("xmark", label: "Fermer") {
                    if let drawer = model.drawer { model.toggleDrawer(drawer) }
                }
            }
            if drawerRows.isEmpty {
                empty("Aucune conversation masquée")
                    .padding(4)
            } else {
                ScrollView {
                    VStack(spacing: 4) {
                        ForEach(drawerRows) { row in
                            conversationRow(row.conversation, subtitle: row.project.name, restoring: true)
                        }
                    }
                }
                .scrollIndicators(.hidden)
                .frame(height: min(maxHeight - 100, CGFloat(drawerRows.count) * 40))
            }
        }.padding(10).frame(width: width, alignment: .leading).background { surface(15) }
    }

    private func conversationRow(_ item: Conversation, subtitle: String? = nil, restoring: Bool = false, isAlert: Bool = false) -> some View {
        let stateLabel: String = switch item.state {
        case .waiting: "En attente"
        case .running: "En cours"
        case .paused: "En pause"
        case .finished: "Terminé"
        case .error: "Erreur"
        }
        let color: Color = switch item.state {
        case .waiting: amber
        case .paused: .white.opacity(0.42)
        case .running, .finished: .mint
        case .error: .red
        }
        let outline: Color = switch item.state {
        case .running: .yellow
        case .finished: .green
        case .waiting: .red
        case .paused, .error: .clear
        }
        let showAction = restoring || hoveredConversationId == item.id

        return HStack(spacing: 5) {
            Button {
                if restoring { model.restore(item) } else { model.open(item) }
            } label: {
                HStack(spacing: 8) {
                    Group {
                        if item.state == .running {
                            ConversationActivityGrid()
                        } else {
                            Circle().fill(color).frame(width: 6, height: 6)
                        }
                    }
                    .frame(width: 14, height: 14)
                    .accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(item.title).font(.system(size: isAlert ? 20 : 15, weight: .semibold)).lineLimit(1)
                        if let preview = item.replyPreview {
                            Text(preview).font(.system(size: isAlert ? 15 : 11))
                                .foregroundStyle(.white.opacity(0.82))
                                .lineLimit(3)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                        Text(subtitle ?? stateLabel).font(.system(size: isAlert ? 13 : 10))
                            .foregroundStyle(.white.opacity(0.66)).lineLimit(1)
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .help(item.title)
            if restoring || item.state == .paused {
                iconButton(restoring ? "eye" : "eye.slash", label: restoring ? "Réafficher" : "Masquer") {
                    if restoring { model.restore(item) } else { model.hide(item) }
                }
                .opacity(showAction ? 1 : 0)
                .allowsHitTesting(showAction)
                .accessibilityHidden(!showAction)
            }
        }
        .padding(.horizontal, 7)
        .frame(height: SideCardLayout.rowHeight(for: item, isAlert: isAlert))
        .background(.white.opacity(0.065), in: RoundedRectangle(cornerRadius: 8))
        .overlay {
            RoundedRectangle(cornerRadius: 8)
                .strokeBorder(outline.opacity(0.85), lineWidth: 1.5)
                .allowsHitTesting(false)
        }
        .background {
            if !restoring && item.state == .paused {
                HoverRegion { inside in
                    if inside { hoveredConversationId = item.id }
                    else if hoveredConversationId == item.id { hoveredConversationId = nil }
                }
            }
        }
        .onDisappear {
            if hoveredConversationId == item.id { hoveredConversationId = nil }
        }
    }

    private func identity(_ project: Project, size: CGFloat, showBadge: Bool = false, tint: ProjectTint? = nil) -> some View {
        Group {
            if let emoji = project.asset?.emoji {
                Text(emoji).font(.system(size: size * 0.78))
            } else if let data = project.asset?.data, let image = NSImage(data: data) {
                Image(nsImage: image).resizable().scaledToFit().padding(tint == nil ? 0 : 4)
            } else {
                Text(project.initials)
                    .font(.system(size: size * 0.34, weight: .bold, design: .rounded))
                    .foregroundStyle(tintTextColor(tint))
                    .frame(width: size, height: size)
                    .background(tint == nil ? palette[project.colorIndex] : .clear,
                                in: RoundedRectangle(cornerRadius: size * 0.28))
            }
        }
        .frame(width: size, height: size)
        .background {
            if let tint {
                RoundedRectangle(cornerRadius: size * 0.28).fill(tintColor(tint))
            }
        }
        .overlay(alignment: .topTrailing) {
            if showBadge && waiting(project) > 0 { badge(waiting(project)).offset(x: 4, y: -3) }
        }
        .overlay(alignment: .bottomLeading) {
            if showBadge && project.isRunning {
                ActivityBars()
                    .padding(.horizontal, 4)
                    .padding(.vertical, 3)
                    .background(ink, in: RoundedRectangle(cornerRadius: 5))
                    .offset(x: -2, y: 6)
                    .accessibilityHidden(true)
            }
        }
    }

    private func badge(_ count: Int) -> some View {
        Text(String(count))
            .font(.system(size: 10, weight: .heavy, design: .monospaced))
            .padding(.horizontal, 5).frame(minWidth: 17, minHeight: 17)
            .foregroundStyle(ink)
            .background(amber, in: Capsule())
    }

    private func iconButton(_ symbol: String, label: String, selected: Bool = false, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.system(size: 12, weight: .semibold))
                .frame(width: 28, height: 28)
                .foregroundStyle(.white.opacity(selected ? 1 : 0.65))
                .background(.white.opacity(selected ? 0.18 : 0.06), in: RoundedRectangle(cornerRadius: 8))
        }.buttonStyle(.plain).accessibilityLabel(label).help(label)
    }

    private func empty(_ label: String) -> some View {
        Text(label).font(.system(size: 11)).foregroundStyle(.white.opacity(0.67))
    }

    private func surface(_ corner: CGFloat) -> some View {
        RoundedRectangle(cornerRadius: corner)
            .fill(ink.opacity(0.98))
            .overlay { RoundedRectangle(cornerRadius: corner).strokeBorder(.white.opacity(0.13), lineWidth: 1) }
    }
}

struct HoverRegion: NSViewRepresentable {
    let onChange: (Bool) -> Void

    func makeNSView(context: Context) -> TrackingView { TrackingView() }

    func updateNSView(_ view: TrackingView, context: Context) {
        view.onChange = onChange
    }

    final class TrackingView: NSView {
        var onChange: (Bool) -> Void = { _ in }
        init() {
            super.init(frame: .zero)
            addTrackingArea(NSTrackingArea(rect: .zero, options: [.inVisibleRect, .mouseEnteredAndExited, .activeAlways],
                                          owner: self, userInfo: nil))
        }

        required init?(coder: NSCoder) { nil }

        override func hitTest(_ point: NSPoint) -> NSView? { nil }
        override func mouseEntered(with event: NSEvent) { onChange(true) }
        override func mouseExited(with event: NSEvent) { onChange(false) }
    }
}

struct ConversationActivityGrid: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        TimelineView(.animation(minimumInterval: 1.0 / 24, paused: reduceMotion)) { context in
            let time = context.date.timeIntervalSinceReferenceDate
            VStack(spacing: 1.25) {
                ForEach(0..<3) { row in
                    HStack(spacing: 1.25) {
                        ForEach(0..<3) { column in
                            RoundedRectangle(cornerRadius: 0.8)
                                .fill(Color(red: 212.0 / 255, green: 168.0 / 255, blue: 0))
                                .frame(width: 3.5, height: 3.5)
                                .opacity(Self.opacity(for: row * 3 + column, at: time, reduceMotion: reduceMotion))
                        }
                    }
                }
            }
        }
    }

    // Match the conversation indicator in the Paseo sidebar.
    static func opacity(for index: Int, at time: TimeInterval, reduceMotion: Bool) -> Double {
        if reduceMotion { return 0.8 }
        let phase = time.truncatingRemainder(dividingBy: 1.5) / 1.5 + Double(index) / 9
        return 0.65 + 0.35 * cos(phase * 2 * .pi)
    }
}

struct ActivityBars: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        TimelineView(.animation(minimumInterval: 1.0 / 24, paused: reduceMotion)) { context in
            let time = context.date.timeIntervalSinceReferenceDate
            HStack(alignment: .bottom, spacing: 2.5) {
                ForEach(0..<3) { index in
                    Capsule()
                        .fill(.yellow)
                        .frame(width: 3, height: 11)
                        .scaleEffect(x: 1, y: Self.scale(for: index, at: time, reduceMotion: reduceMotion),
                                     anchor: .bottom)
                }
            }
        }
    }

    static func scale(for index: Int, at time: TimeInterval, reduceMotion: Bool) -> CGFloat {
        if reduceMotion { return [0.55, 1, 0.75][index] }
        let phase = time.truncatingRemainder(dividingBy: 2.3) / 2.3 - Double(index) * 0.21
        return 0.72 + 0.27 * cos(phase * 2 * .pi)
    }
}

private struct RailGripLabel: View {
    let height: CGFloat
    let onDrag: (RailDrag, CGPoint) -> Void
    @State private var hovered = false

    var body: some View {
        Image(systemName: "line.3.horizontal")
            .font(.system(size: 10, weight: .semibold))
            .foregroundStyle(.white.opacity(0.75))
            .frame(width: 32, height: height)
            .background {
                RoundedRectangle(cornerRadius: 7)
                    .fill(.black.opacity(0.8))
                    .overlay { RoundedRectangle(cornerRadius: 7).strokeBorder(.white.opacity(0.13), lineWidth: 1) }
            }
            .opacity(hovered ? 1 : 0)
            .background(.black.opacity(0.012))
            .overlay { RailGrip(onDrag: onDrag, onHover: { hovered = $0 }) }
            .accessibilityLabel("Déplacer les bulles")
    }
}

struct RailGrip: NSViewRepresentable {
    let onDrag: (RailDrag, CGPoint) -> Void
    var onHover: (Bool) -> Void = { _ in }
    var onClick: (() -> Void)? = nil

    func makeNSView(context: Context) -> GripView { GripView() }
    func updateNSView(_ view: GripView, context: Context) {
        view.onDrag = onDrag
        view.onHover = onHover
        view.onClick = onClick
    }

    final class GripView: NSView {
        var onDrag: (RailDrag, CGPoint) -> Void = { _, _ in }
        var onHover: (Bool) -> Void = { _ in }
        var onClick: (() -> Void)?
        private var start: CGPoint?
        private var dragging = false

        init() {
            super.init(frame: .zero)
            addTrackingArea(NSTrackingArea(rect: .zero, options: [.inVisibleRect, .mouseEnteredAndExited, .activeAlways],
                                          owner: self, userInfo: nil))
        }

        required init?(coder: NSCoder) { nil }

        override func mouseEntered(with event: NSEvent) { onHover(true) }
        override func mouseExited(with event: NSEvent) { onHover(false) }
        override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
        override func resetCursorRects() { addCursorRect(bounds, cursor: .openHand) }

        override func mouseDown(with event: NSEvent) {
            start = window?.convertPoint(toScreen: event.locationInWindow)
        }

        override func mouseDragged(with event: NSEvent) {
            guard let start, let point = window?.convertPoint(toScreen: event.locationInWindow) else { return }
            if !dragging {
                guard hypot(point.x - start.x, point.y - start.y) >= 3 else { return }
                dragging = true
                onDrag(.start, start)
            }
            onDrag(.move, point)
        }

        override func mouseUp(with event: NSEvent) {
            defer {
                start = nil
                dragging = false
            }
            if dragging, let point = window?.convertPoint(toScreen: event.locationInWindow) {
                onDrag(.finish, point)
            } else if start != nil, bounds.contains(convert(event.locationInWindow, from: nil)) {
                onClick?()
            }
        }
    }
}
