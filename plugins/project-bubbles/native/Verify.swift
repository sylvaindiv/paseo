import AppKit
import SwiftUI

func verifyBubbles(in directory: URL) throws {
    let preferences = directory.appendingPathComponent("test-preferences.json")
    try? FileManager.default.removeItem(at: preferences)
    defer { try? FileManager.default.removeItem(at: preferences) }
    try Data(#"{"mode":"dock","hidden":["previous"],"tints":{"studio":"teal"},"railPosition":{"point":[190,460],"docked":false}}"#.utf8).write(to: preferences)
    let migrated = BubbleModel(preferences: preferences) { _ in }
    precondition(migrated.hidden == ["previous"] && migrated.tints == ["studio": .teal] && migrated.railPosition?.point == CGPoint(x: 190, y: 460))
    try FileManager.default.removeItem(at: preferences)
    var opened: [String] = []
    let model = BubbleModel(preferences: preferences) { opened.append($0) }
    var reduceMotion = false
    let display = FloatingWindow(model: model, reduceMotion: { reduceMotion })
    display.panel.ignoresMouseEvents = true
    display.popover.ignoresMouseEvents = true
    defer { display.orderOut() }
    func settle(_ seconds: TimeInterval = 0.12) {
        RunLoop.current.run(until: Date(timeIntervalSinceNow: seconds))
    }

    func waitForCloseRequest() {
        let deadline = Date(timeIntervalSinceNow: 1)
        while model.selectedProject != nil && Date() < deadline { settle(0.008) }
        precondition(model.selectedProject == nil)
    }

    func capture(_ name: String, includesPopover: Bool = false) throws {
        let windows = includesPopover ? [display.popover, display.panel] : [display.panel]
        let area = windows.map(\.frame).reduce(NSRect.null) { $0.union($1) }
        let image = NSImage(size: area.size)
        image.lockFocus()
        for window in windows {
            guard let view = window.contentView,
                  let bitmap = view.bitmapImageRepForCachingDisplay(in: view.bounds) else {
                image.unlockFocus()
                throw CocoaError(.fileWriteUnknown)
            }
            view.cacheDisplay(in: view.bounds, to: bitmap)
            let piece = NSImage(size: view.bounds.size)
            piece.addRepresentation(bitmap)
            piece.draw(in: window.frame.offsetBy(dx: -area.minX, dy: -area.minY))
        }
        image.unlockFocus()
        guard let tiff = image.tiffRepresentation,
              let png = NSBitmapImageRep(data: tiff)?.representation(using: .png, properties: [:]) else {
            throw CocoaError(.fileWriteUnknown)
        }
        try png.write(to: directory.appendingPathComponent("\(name).png"))
    }

    func click(_ panel: NSPanel, x: CGFloat, fromTop: CGFloat) {
        let location = NSPoint(x: x, y: panel.frame.height - fromTop)
        for eventType in [NSEvent.EventType.leftMouseDown, .leftMouseUp] {
            let click = NSEvent.mouseEvent(with: eventType, location: location, modifierFlags: [],
                                           timestamp: ProcessInfo.processInfo.systemUptime,
                                           windowNumber: panel.windowNumber, context: nil,
                                           eventNumber: 1, clickCount: 1, pressure: 1)!
            panel.sendEvent(click)
        }
        settle()
    }

    func hoverViews(in view: NSView) -> [HoverRegion.TrackingView] {
        if let tracker = view as? HoverRegion.TrackingView { return [tracker] }
        return view.subviews.flatMap(hoverViews(in:))
    }

    func hover(_ tracker: NSView, entered: Bool) {
        let type: NSEvent.EventType = entered ? .mouseEntered : .mouseExited
        let event = NSEvent.enterExitEvent(with: type, location: .zero, modifierFlags: [],
                                           timestamp: ProcessInfo.processInfo.systemUptime,
                                           windowNumber: display.panel.windowNumber, context: nil,
                                           eventNumber: 1, trackingNumber: 1, userData: nil)!
        if entered { tracker.mouseEntered(with: event) } else { tracker.mouseExited(with: event) }
    }

    func findGrip(in view: NSView) -> RailGrip.GripView? {
        if let grip = view as? RailGrip.GripView { return grip }
        return view.subviews.lazy.compactMap(findGrip(in:)).first
    }

    func dragRail(by delta: CGPoint) {
        let grip = findGrip(in: display.content)!
        let panel = display.panel
        let start = panel.convertPoint(toScreen: grip.convert(NSPoint(x: grip.bounds.midX, y: grip.bounds.midY), to: nil))
        let end = CGPoint(x: start.x + delta.x, y: start.y + delta.y)
        func event(_ type: NSEvent.EventType, at point: CGPoint) -> NSEvent {
            NSEvent.mouseEvent(with: type, location: panel.convertPoint(fromScreen: point), modifierFlags: [],
                               timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: panel.windowNumber,
                               context: nil, eventNumber: 1, clickCount: 1, pressure: 1)!
        }
        grip.mouseDown(with: event(.leftMouseDown, at: start))
        grip.mouseDragged(with: event(.leftMouseDragged, at: end))
        grip.mouseUp(with: event(.leftMouseUp, at: end))
        settle()
    }

    let image = Data("""
    <svg xmlns="http://www.w3.org/2000/svg" width="48" height="48">
      <circle cx="24" cy="24" r="23" fill="#5564ed"/>
      <path d="M24 7L28 19L41 24L28 29L24 41L20 29L7 24L20 19Z" fill="#f3edc2"/>
    </svg>
    """.utf8)
    precondition(NSImage(data: image) != nil)
    let paused = Conversation(id: "paused", title: "Accueil du site", state: .paused)
    let waiting = Conversation(id: "waiting", title: "Plan à valider", state: .waiting)
    let question = Conversation(id: "question", title: "Question sur les réservations", state: .waiting)
    let running = Conversation(id: "running", title: "Tests de paiement", state: .running)

    func snapshot(_ item: Conversation) -> Snapshot {
        Snapshot(projects: [
            Project(id: "studio", name: "Studio Éclipse", conversations: [waiting, question, item], asset: .init(data: image)),
            Project(id: "club", name: "Padel Club", conversations: [running], asset: .init(emoji: "🎾")),
            Project(id: "site", name: "Site local", conversations: [
                Conversation(id: "site", title: "Mise à jour", state: .running),
            ]),
        ], online: true, partial: false)
    }

    do {
        model.apply(snapshot(paused))
        precondition(model.waiting.count == 2 && model.projects[0].waiting == 2)
        model.hide(waiting)
        precondition(model.hidden.isEmpty)
        model.hide(paused)
        precondition(model.visible(model.projects[0]).count == 2 && model.hiddenRows.map(\.id) == [paused.id])
        model.open(paused)
        precondition(opened.isEmpty)
        model.restore(paused)
        precondition(model.hidden.isEmpty && model.visible(model.projects[0]).last?.id == paused.id)

        for state: Conversation.State in [.running, .waiting] {
            model.hide(paused)
            let reloaded = BubbleModel(preferences: preferences) { _ in }
            precondition(reloaded.hidden.contains(paused.id))
            model.apply(snapshot(Conversation(id: paused.id, title: paused.title, state: state)))
            precondition(model.hidden.isEmpty && model.visible(model.projects[0]).count == 3)
            precondition(model.waiting.count == (state == .waiting ? 3 : 2))
            model.apply(snapshot(paused))
        }
        do {
            display.place()
            settle()
            precondition(model.selectedProject == nil)
            precondition(!model.projects[0].isRunning && model.projects[1].isRunning)
            let activePhase = (0..<3).map { ActivityBars.scale(for: $0, at: 0, reduceMotion: false) }
            let nextPhase = (0..<3).map { ActivityBars.scale(for: $0, at: 0.5, reduceMotion: false) }
            precondition(Set(activePhase).count == 3 && activePhase != nextPhase)
            precondition(ActivityBars.scale(for: 0, at: 0, reduceMotion: true) ==
                         ActivityBars.scale(for: 0, at: 0.5, reduceMotion: true))
            try capture("side-rest")
            let grip = findGrip(in: display.content)!
            let restingFrame = display.panel.frame
            hover(grip, entered: true)
            settle()
            precondition(display.panel.frame == restingFrame, "Grip hover moved rail from \(restingFrame) to \(display.panel.frame)")
            try capture("side-grip")
            hover(grip, entered: false)
            settle()
            let trackers = hoverViews(in: display.content)
            precondition(trackers.count == 3)
            precondition(trackers.allSatisfy { tracker in
                tracker.trackingAreas.contains { $0.options.contains(.activeAlways) }
            })
            let rail = display.panel.frame
            model.hide(paused)
            settle()
            precondition(display.panel.frame == rail, "Hiding a conversation must not add an eye to the rail")
            model.toggleDrawer(.hidden)
            settle()
            precondition(display.popover.isVisible && display.panel.frame == rail)
            model.toggleDrawer(.hidden)
            model.restore(paused)
            settle()
            let fromTop = trackers.sorted { $0.convert(.zero, to: nil).y > $1.convert(.zero, to: nil).y }
            let bubble = fromTop[0]
            hover(bubble, entered: true)
            settle()
            precondition(model.selectedProject == "studio" && display.popover.isVisible)
            precondition(display.panel.frame == rail)
            let card = hoverViews(in: display.popoverContent)[0]
            hover(bubble, entered: false)
            hover(card, entered: true)
            settle(0.3)
            precondition(model.selectedProject == "studio" && display.panel.frame == rail)
            hover(card, entered: false)
            waitForCloseRequest()
            display.place()
            precondition(model.closingSideProject?.id == "studio")
            precondition(display.popover.isVisible && display.panel.frame == rail)
            hover(bubble, entered: true)
            settle(0.22)
            precondition(model.selectedProject == "studio" && model.closingSideProject == nil)
            precondition(display.popover.isVisible && display.popover.alphaValue == 1)
            hover(bubble, entered: false)
            settle(0.5)
            precondition(model.selectedProject == nil && !display.popover.isVisible)
            reduceMotion = true
            hover(bubble, entered: true)
            settle()
            precondition(display.popover.alphaValue == 1)
            hover(bubble, entered: false)
            waitForCloseRequest()
            display.place()
            precondition(!display.popover.isVisible, "Reduced Motion must skip the fade")
            reduceMotion = false
            hover(bubble, entered: true)
            settle()
            func hasOutgoingProject() -> Bool { display.isFollowingBubble }
            settle(0.13)
            let firstFrame = display.popover.frame
            hover(bubble, entered: false)
            hover(fromTop[1], entered: true)
            var samples: [NSRect] = []
            var crossfaded = false
            var carrierFrames = Set<String>()
            var capturedMotion = false
            let sampleDeadline = Date(timeIntervalSinceNow: 0.30)
            repeat {
                settle(0.012)
                samples.append(display.shownPopoverFrame)
                if hasOutgoingProject() {
                    crossfaded = true
                    carrierFrames.insert(NSStringFromRect(display.popover.frame))
                    if !capturedMotion && abs(display.shownPopoverFrame.height - firstFrame.height) > 10 {
                        try capture("side-follow-mid", includesPopover: true)
                        capturedMotion = true
                    }
                }
            } while Date() < sampleDeadline
            let nextFrame = display.popover.frame
            precondition(crossfaded, "The outgoing list must overlap the incoming list during the transition")
            precondition(carrierFrames.count == 1, "The native window must stay fixed during the transition")
            precondition(nextFrame.height < firstFrame.height && nextFrame.minY != firstFrame.minY)
            precondition(samples.contains { frame in
                frame.height < firstFrame.height && frame.height > nextFrame.height &&
                frame.minY != firstFrame.minY && frame.minY != nextFrame.minY
            }, "Expected intermediate height and position, got \(samples)")
            precondition(!hasOutgoingProject() && display.panel.frame == rail)
            reduceMotion = true
            hover(fromTop[1], entered: false)
            hover(bubble, entered: true)
            settle(0.05)
            precondition(display.popover.frame == firstFrame && !hasOutgoingProject())
            reduceMotion = false
            let popoverNumber = display.popover.windowNumber
            var previous = 0
            for index in [1, 2, 1, 0] {
                hover(fromTop[previous], entered: false)
                hover(fromTop[index], entered: true)
                settle()
                precondition(model.selectedProject == model.projects[index].id)
                precondition(display.panel.frame == rail && display.popover.windowNumber == popoverNumber)
                precondition(display.popover.isVisible)
                previous = index
            }
            settle(0.15)
            precondition(display.popover.frame == firstFrame && !hasOutgoingProject(),
                         "Rapid moves must settle on the most recent bubble")
            precondition(firstFrame.width == SideCardLayout.width(in: NSScreen.screens.first!.visibleFrame.size) + 8)
            precondition(firstFrame.width > 300)
            let bubbleCenter = bubble.convert(NSPoint(x: bubble.bounds.midX, y: bubble.bounds.midY), to: nil)
            click(display.panel, x: bubbleCenter.x, fromTop: display.panel.frame.height - bubbleCenter.y)
            precondition(model.sideColorsOpen, "The bubble icon must open customization")
            click(display.popover, x: 29, fromTop: 25)
            precondition(!model.sideColorsOpen, "The header icon must close customization")
            click(display.popover, x: 29, fromTop: 25)
            precondition(model.sideColorsOpen, "The header icon must open customization")
            click(display.popover, x: 140, fromTop: 61)
            precondition(model.tints == ["studio": .teal], "Tint click did not apply to the selected project")
            let reloaded = BubbleModel(preferences: preferences) { _ in }
            precondition(reloaded.tints == ["studio": .teal])
            try capture("side-colors", includesPopover: true)
            click(display.popover, x: 24, fromTop: 61)
            precondition(model.tints.isEmpty, "Reset did not remove the tint")
            model.setTint(.teal, for: model.projects[0])
            click(display.popover, x: 29, fromTop: 25)
            precondition(!model.sideColorsOpen)
        }
        display.place()
        settle()
        click(display.popover, x: 79, fromTop: 63)
        precondition(opened == [waiting.id], "Click did not open the expected conversation")
        opened.removeAll()
    }

    do {
        let plan = BubbleRequest(key: "plan", projectId: "studio", agentId: waiting.id)
        let question = BubbleRequest(key: "form", projectId: "studio", agentId: paused.id)
        let other = BubbleRequest(key: "other", projectId: "extra", agentId: "other-agent")
        let extra = Project(id: "extra", name: "Autre projet", conversations: [])
        model.applyRequests([plan], extra: [])
        precondition(model.requestProject == "studio")
        model.sideBubbleHover("club", inside: true, offset: 200)
        model.applyRequests([plan, question, other], extra: [extra])
        settle()
        precondition(model.requestProject == "studio" && !display.popover.isVisible)
        precondition(model.requestCount(for: "studio") == 2 && model.projects.contains { $0.id == "extra" })
        model.collapseRequest()
        model.applyRequests([plan, question, other], extra: [extra])
        precondition(model.requestProject == nil)
        model.showRequest("extra")
        precondition(model.requestProject == "extra")
        model.applyRequests([plan, question], extra: [])
        precondition(model.requestProject == nil && !model.projects.contains { $0.id == "extra" })
        model.applyRequests([], extra: [])
        print("Requests: pinned selection, project counts, collapse, reopen, remote resolution")
    }
    settle()
    let screen = NSScreen.screens.first!.visibleFrame
    let dock = display.panel.frame
    let trackers = hoverViews(in: display.content)
    precondition(abs(trackers[0].bounds.width - (38 * 1.3 + 6)) < 1)
    dragRail(by: CGPoint(x: -400, y: 180))
    let custom = display.panel.frame
    precondition(abs(custom.minX - (dock.minX - 400)) < 1)
    precondition(abs(custom.maxY - (dock.maxY + 180)) < 1)
    precondition(model.railPosition?.docked == false)
    let moved = BubbleModel(preferences: preferences) { _ in }
    precondition(moved.railPosition == model.railPosition)
    precondition(RailPosition.frame(size: custom.size, in: screen, position: moved.railPosition) == custom)
    let many = (0..<40).map { project in
        Project(id: "\(project)", name: "Projet \(project)", conversations: (0..<80).map { row in
            Conversation(id: "\(project)-\(row)", title: "Conversation \(row)", state: .running)
        })
    }
    let original = snapshot(paused)
    model.apply(Snapshot(projects: Array(original.projects.prefix(1)), online: true, partial: false))
    settle()
    precondition(display.panel.frame.height < custom.height && display.panel.frame.maxY == custom.maxY)
    model.apply(Snapshot(projects: many, online: true, partial: false))
    settle()
    precondition(screen.contains(display.panel.frame) && display.panel.frame.maxY == custom.maxY)
    model.apply(original)
    settle()
    dragRail(by: CGPoint(x: dock.minX - custom.minX - 20, y: dock.minY - custom.minY + 25))
    precondition(model.railPosition?.docked == true && display.panel.frame == dock)
    let snapped = BubbleModel(preferences: preferences) { _ in }
    precondition(snapped.railPosition == model.railPosition)
    model.apply(Snapshot(projects: Array(original.projects.prefix(1)), online: true, partial: false))
    settle()
    precondition(display.panel.frame.height < dock.height && display.panel.frame.minY == dock.minY)
    precondition(BubbleTint.allCases.count == 24)
    print("Side: native grip drag, top and bottom alignment, snap and reload, 24 colors")

    model.apply(Snapshot(projects: many, online: true, partial: false))
    model.showSideProject("0", offset: 2_000)
    settle()
    let currentArea = NSScreen.screens.first!.visibleFrame
    precondition(currentArea.contains(display.panel.frame), "Tall rail \(display.panel.frame) outside \(currentArea)")
    precondition(currentArea.contains(display.popover.frame), "Tall card \(display.popover.frame) outside \(currentArea)")
    precondition(abs(display.panel.frame.minY - currentArea.minY - 10) < 1)
    precondition(abs(display.panel.frame.maxX - currentArea.maxX + 10) < 1)
    print("Side: stable rail during hover switches, tint selection and reset, old preferences, viewport bounds")

}
