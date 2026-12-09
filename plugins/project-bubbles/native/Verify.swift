import AppKit
import SwiftUI

func verifyBubbles(in directory: URL) throws {
    let preferences = directory.appendingPathComponent("test-preferences.json")
    try? FileManager.default.removeItem(at: preferences)
    defer { try? FileManager.default.removeItem(at: preferences) }
    try Data(#"{"mode":"dock","hidden":["previous"],"tints":{"studio":"teal"},"railPosition":{"point":[190,460],"docked":false}}"#.utf8).write(to: preferences)
    let migrated = BubbleModel(preferences: preferences) { _ in }
    precondition(migrated.hidden == ["previous"] && migrated.tints == ["studio": .preset(.teal)] && migrated.railPosition?.point == CGPoint(x: 190, y: 460))
    try FileManager.default.removeItem(at: preferences)
    var opened: [String] = []
    var openedProjects: [String] = []
    let model = BubbleModel(preferences: preferences, openProject: { openedProjects.append($0) }) { opened.append($0) }
    var reduceMotion = false
    var placement: [String: Any] = [:]
    let display = FloatingWindow(model: model, report: { placement = $0 },
                                 monitorsInput: false, reduceMotion: { reduceMotion })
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

    func capture(_ name: String, includesPopover: Bool = false, window: NSPanel? = nil) throws {
        let windows = window.map { [$0] } ?? (includesPopover ? [display.popover, display.panel] : [display.panel])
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

    func cardHoverView() -> HoverRegion.TrackingView {
        hoverViews(in: display.popoverContent).max { $0.bounds.height < $1.bounds.height }!
    }

    func hover(_ tracker: NSView, entered: Bool) {
        let type: NSEvent.EventType = entered ? .mouseEntered : .mouseExited
        let event = NSEvent.enterExitEvent(with: type, location: .zero, modifierFlags: [],
                                           timestamp: ProcessInfo.processInfo.systemUptime,
                                           windowNumber: display.panel.windowNumber, context: nil,
                                           eventNumber: 1, trackingNumber: 1, userData: nil)!
        if entered { tracker.mouseEntered(with: event) } else { tracker.mouseExited(with: event) }
    }

    func findGrip(in view: NSView, onBubble: Bool = false) -> RailGrip.GripView? {
        if let grip = view as? RailGrip.GripView, (grip.onClick != nil) == onBubble { return grip }
        return view.subviews.lazy.compactMap { findGrip(in: $0, onBubble: onBubble) }.first
    }

    func interactWithRail(by delta: CGPoint, onBubble: Bool = false) {
        let grip = findGrip(in: display.content, onBubble: onBubble)!
        let panel = display.panel
        let start = panel.convertPoint(toScreen: grip.convert(NSPoint(x: grip.bounds.midX, y: grip.bounds.midY), to: nil))
        precondition(display.content.hitTest(panel.convertPoint(fromScreen: start)) === grip)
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
            let card = cardHoverView()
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
            let screen = NSScreen.screens.first!.visibleFrame
            let expectedWidth = min(screen.width - 126, 480) + 2 * SideCardLayout.transitionInset
            precondition(firstFrame.width == expectedWidth, "The open panel must use the wider layout")
            let bubbleCenter = bubble.convert(NSPoint(x: bubble.bounds.midX, y: bubble.bounds.midY), to: nil)
            click(display.panel, x: bubbleCenter.x, fromTop: display.panel.frame.height - bubbleCenter.y)
            precondition(openedProjects == ["studio"] && !model.sideColorsOpen,
                         "The bubble must open the project's most recent conversation")
            click(display.popover, x: 29, fromTop: 25)
            precondition(model.sideColorsOpen, "The header icon must open customization")
            click(display.popover, x: 169, fromTop: 61)
            precondition(model.tints == ["studio": .preset(.teal)], "Tint click did not apply to the selected project")
            let reloaded = BubbleModel(preferences: preferences) { _ in }
            precondition(reloaded.tints == ["studio": .preset(.teal)])
            let picker = NSColorPanel.shared
            picker.ignoresMouseEvents = true
            click(display.popover, x: 53, fromTop: 61)
            precondition(picker.isVisible, "The custom color opens the macOS picker")
            let onscreen = CGWindowListCopyWindowInfo(.optionOnScreenOnly, kCGNullWindowID) as? [[String: Any]] ?? []
            precondition(!picker.hidesOnDeactivate && onscreen.contains {
                ($0[kCGWindowNumber as String] as? Int) == picker.windowNumber
            }, "The picker must stay onscreen while another app is active")
            precondition(display.popover.screen?.visibleFrame.contains(picker.frame) == true,
                         "The picker must open on the same display as the project card")
            try capture("color-picker", window: picker)
            picker.color = NSColor(srgbRed: 0.1, green: 0.42, blue: 0.85, alpha: 1)
            NSApp.sendAction(#selector(FloatingWindow.applyCustomColor(_:)), to: display, from: picker)
            picker.orderOut(nil)
            settle()
            let custom = BubbleModel(preferences: preferences) { _ in }
            precondition(custom.tints == ["studio": .custom(0x1A6BD9)], "The custom color persists on the chosen project")
            try capture("side-colors", includesPopover: true)
            click(display.popover, x: 24, fromTop: 61)
            precondition(model.tints.isEmpty, "Reset did not remove the tint")
            model.setTint(.preset(.teal), for: model.projects[0].id)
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
        let secondPlan = BubbleRequest(key: "second-plan", projectId: "studio", agentId: paused.id)
        let other = BubbleRequest(key: "other", projectId: "extra", agentId: "other-agent")
        let extra = Project(id: "extra", name: "Autre projet", conversations: [])
        model.applyRequests([plan], extra: [])
        precondition(model.requestProject == "studio")
        model.sideBubbleHover("club", inside: true, offset: 200)
        model.applyRequests([plan, secondPlan, other], extra: [extra])
        settle()
        precondition(model.requestProject == "studio" && !display.popover.isVisible)
        precondition(model.requestCount(for: "studio") == 2 && model.projects.contains { $0.id == "extra" })
        precondition(model.railProjects.map(\.id) == ["studio"], "Only the project awaiting a reply must be shown")
        model.collapseRequest()
        model.applyRequests([plan, secondPlan, other], extra: [extra])
        precondition(model.requestProject == nil)
        settle()
        precondition(placement["frame"] is NSNull)
        model.sideBubbleHover("studio", inside: true, offset: 0)
        settle()
        precondition(model.requestProject == "studio" && !display.popover.isVisible)
        precondition(placement["projectId"] as? String == "studio" && placement["frame"] is [String: Any])
        model.applyRequests([secondPlan, other], extra: [extra])
        precondition(model.requestProject == "studio" && model.requestCount(for: "studio") == 1)
        model.applyRequests([other], extra: [extra])
        settle()
        precondition(model.requestProject == "extra")
        precondition(placement["projectId"] as? String == "extra" && placement["frame"] is [String: Any])
        model.collapseRequest()
        model.applyRequests([other], extra: [extra])
        settle()
        precondition(model.requestProject == nil && placement["frame"] is NSNull)
        model.sideBubbleHover("extra", inside: true, offset: 0)
        settle()
        precondition(model.requestProject == "extra")
        precondition(placement["projectId"] as? String == "extra" && placement["frame"] is [String: Any])
        model.applyRequests([plan, secondPlan], extra: [])
        precondition(model.requestProject == "studio" && !model.projects.contains { $0.id == "extra" })
        model.applyRequests([], extra: [])
        print("Requests: pinned selection, project counts, collapse, reopen, remote resolution")
    }
    settle()
    do {
        let frontmost = NSWorkspace.shared.frontmostApplication?.processIdentifier
        let closedTab = Conversation(id: "closed", title: "Exporter les réservations", state: .finished,
                                     replyPreview: "Le fichier des réservations est prêt.\nLes doublons ont été retirés.\nLes totaux correspondent au tableau de bord.")
        let completed = Project(id: "studio", name: "Studio Éclipse", conversations: [closedTab])
        let failed = Conversation(id: "retry", title: "Échec de la vérification", state: .error)
        let failedProject = Project(id: "club", name: "Padel Club", conversations: [failed])
        model.showActivity(completed)
        model.apply(snapshot(paused))
        settle()
        precondition(display.popover.isVisible && model.sideProject?.id == "studio")
        precondition(model.visible(model.sideProject!).first?.id == closedTab.id)
        let screen = NSScreen.screens.first!.visibleFrame.size
        let expandedWidth = min(screen.width - 126, 640) + 2 * SideCardLayout.transitionInset
        precondition(display.popover.frame.width == expandedWidth, "Completing a conversation must widen the card for its reply")
        precondition(SideCardLayout.rowHeight(for: closedTab) > SideCardLayout.rowHeight(for: paused))
        model.sideCardHover(false)
        settle(0.35)
        precondition(display.popover.isVisible && !display.popover.canBecomeKey)
        precondition(NSWorkspace.shared.frontmostApplication?.processIdentifier == frontmost)
        click(display.panel, x: 1, fromTop: 1)
        precondition(display.popover.isVisible, "A click outside the card must keep it open")
        precondition(model.railProjects.map(\.id) == ["studio"])
        precondition(model.visibleWorkspaces(completed).flatMap(\.conversations).map(\.id) == [closedTab.id])
        try capture("activity-open", includesPopover: true)
        display.handleCloseShortcut(keyCode: 0, modifiers: 0)
        precondition(model.sideProject?.id == "studio")
        display.closeShortcut = nil
        display.handleCloseShortcut(keyCode: 53, modifiers: 0)
        precondition(model.sideProject?.id == "studio")
        display.closeShortcut = BubbleCloseShortcut(keyCode: 0, modifiers: 1 << 20)
        display.handleCloseShortcut(keyCode: 0, modifiers: 0)
        precondition(model.sideProject?.id == "studio")
        display.handleCloseShortcut(keyCode: 0, modifiers: 1 << 20)
        display.closeShortcut = BubbleCloseShortcut(keyCode: 53, modifiers: 0)
        model.apply(snapshot(paused))
        settle()
        precondition(!display.popover.isVisible && !model.visible(model.projects[0]).contains { $0.id == closedTab.id })
        precondition(model.railProjects.count > 1, "Dismissing the alert must restore the other projects")

        model.showActivity(Project(id: "studio", name: completed.name, conversations: [waiting]))
        settle()
        precondition(display.popover.isVisible && model.railProjects.map(\.id) == ["studio"])
        precondition(model.visibleWorkspaces(completed).flatMap(\.conversations).map(\.id) == [waiting.id])
        try capture("waiting-reply", includesPopover: true)
        model.dismissProjectPanel()

        let plan = BubbleRequest(key: "next-plan", projectId: "studio", agentId: waiting.id)
        model.applyRequests([plan], extra: [])
        model.showActivity(completed)
        model.showActivity(failedProject)
        settle()
        precondition(model.requestProject == "studio" && !display.popover.isVisible)
        model.collapseRequest()
        settle(0.3)
        precondition(display.popover.isVisible && model.sideProject?.id == "club")
        precondition(model.visible(model.sideProject!).first?.state == .error)
        let activityCard = cardHoverView()
        hover(activityCard, entered: true)
        settle()
        precondition(display.popover.isVisible)
        hover(activityCard, entered: false)
        settle()
        precondition(!display.popover.isVisible && model.selectedProject == nil, "Leaving the card must close it")
        try capture("activity-closed-after-hover")
        print("Activity: closed tab, request priority, latest project, Escape, outside click ignored, hover exit, inactive window")
    }
    do {
        model.applyRequests([], extra: [])
        let payments = Conversation(id: running.id, title: running.title, state: .running,
                                    workspaceId: "payments", workspaceName: "Paiements")
        let form = Conversation(id: "check", title: "Vérification du formulaire", state: .running,
                                workspaceId: "forms", workspaceName: "Formulaires")
        let page = Conversation(id: paused.id, title: paused.title, state: .paused,
                                workspaceId: "payments", workspaceName: "Paiements")
        let studio = Project(id: "studio", name: "Studio Éclipse", conversations: [
            payments, form, page,
        ], asset: .init(data: image))
        model.apply(Snapshot(projects: [studio], online: true, partial: false))
        model.showSideProject(studio.id, offset: 0)
        settle()
        precondition(display.popover.isVisible)
        let first = (0..<9).map { ConversationActivityGrid.opacity(for: $0, at: 0, reduceMotion: false) }
        let later = (0..<9).map { ConversationActivityGrid.opacity(for: $0, at: 0.5, reduceMotion: false) }
        precondition(first != later && first.allSatisfy { (0.3...1).contains($0) })
        precondition((0..<9).allSatisfy { ConversationActivityGrid.opacity(for: $0, at: 0.5, reduceMotion: true) == 0.8 })
        let groups = model.visibleWorkspaces(studio)
        precondition(groups.map(\.name) == ["Paiements", "Formulaires"])
        precondition(groups.map { $0.conversations.map(\.id) } == [[payments.id, page.id], [form.id]])
        try capture("workspace-groups", includesPopover: true)
        let expandedFrame = display.popover.frame
        let secondHeading = 57 + SideCardLayout.workspaceHeadingHeight + 4 + 2 * 40
        click(display.popover, x: expandedFrame.width - 45, fromTop: secondHeading)
        precondition(display.popover.frame.height < expandedFrame.height,
                     "The workspace title must collapse its conversations")
        precondition(display.popover.frame.maxY == expandedFrame.maxY,
                     "The workspace title must stay under the pointer")
        let reloaded = BubbleModel(preferences: preferences) { _ in }
        reloaded.apply(model.snapshot)
        precondition(reloaded.visibleWorkspaces(studio).map(\.isCollapsed) == [false, true],
                     "Only the selected workspace must stay collapsed after reloading")
        try capture("workspace-collapsed", includesPopover: true)
        click(display.popover, x: expandedFrame.width - 45, fromTop: secondHeading)
        precondition(display.popover.frame == expandedFrame, "The workspace title must expand its conversations")
        let pausedRow = hoverViews(in: display.popoverContent).first { $0.bounds.height == 36 }!
        let actionPoint = pausedRow.convert(NSPoint(x: pausedRow.bounds.maxX - 21, y: pausedRow.bounds.midY), to: nil)
        let actionTop = expandedFrame.height - actionPoint.y
        click(display.popover, x: actionPoint.x, fromTop: actionTop)
        precondition(!model.hidden.contains(page.id), "The hide action must ignore clicks without hover")
        hover(pausedRow, entered: true)
        settle()
        try capture("conversation-hover", includesPopover: true)
        hover(pausedRow, entered: false)
        settle()
        click(display.popover, x: actionPoint.x, fromTop: actionTop)
        precondition(!model.hidden.contains(page.id), "The hide action must disappear on hover exit")
        hover(pausedRow, entered: true)
        settle()
        click(display.popover, x: actionPoint.x, fromTop: actionTop)
        precondition(model.hidden.contains(page.id), "The hovered conversation can be hidden")
        model.restore(page)
        model.toggleWorkspace("forms")
        let finished = Conversation(id: "finished-form", title: "Formulaire livré", state: .finished,
                                    workspaceId: "forms", workspaceName: "Formulaires",
                                    replyPreview: "Le formulaire est prêt.\nLe parcours de réservation a été vérifié.")
        model.showActivity(Project(id: studio.id, name: studio.name, conversations: [finished]))
        let alertedGroups = model.visibleWorkspaces(studio)
        precondition(alertedGroups.count == 1 && alertedGroups.first?.name == nil)
        precondition(alertedGroups.flatMap(\.conversations).map(\.id) == [finished.id])
        settle()
        display.handleCloseShortcut(keyCode: 53, modifiers: 0)
        model.sideBubbleHover(studio.id, inside: true, offset: 0)
        settle()
        precondition(display.popover.isVisible && model.visibleWorkspaces(studio).map(\.isCollapsed) == [false, true],
                     "Reopening must restore the saved workspace layout")
        try capture("restored-workspaces", window: display.popover)
        let failed = Conversation(id: "failed-form", title: "Vérification en échec", state: .error,
                                  workspaceId: "forms", workspaceName: "Formulaires")
        model.showActivity(Project(id: studio.id, name: studio.name, conversations: [failed]))
        precondition(model.visibleWorkspaces(studio).map(\.isCollapsed) == [true, false],
                     "An error must use the saved workspace layout")
        model.dismissProjectPanel()
        model.toggleWorkspace("forms")
        let statuses = Project(id: studio.id, name: studio.name, conversations: [
            payments, finished, waiting, question, page,
        ], asset: studio.asset)
        model.apply(Snapshot(projects: [statuses], online: true, partial: false))
        model.showSideProject(statuses.id, offset: 0)
        settle()
        try capture("conversation-status", window: display.popover)
        model.dismissProjectPanel()
        model.apply(snapshot(paused))
        settle()
    }
    let screen = NSScreen.screens.first!.visibleFrame
    let dock = display.panel.frame
    let trackers = hoverViews(in: display.content)
    precondition(abs(trackers[0].bounds.width - (38 * 1.3 + 6)) < 1)
    let projectClicks = openedProjects.count
    interactWithRail(by: CGPoint(x: 1, y: 0), onBubble: true)
    precondition(openedProjects.count == projectClicks + 1 && display.panel.frame == dock)
    interactWithRail(by: CGPoint(x: -400, y: 180), onBubble: true)
    precondition(openedProjects.count == projectClicks + 1)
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
    interactWithRail(by: CGPoint(x: dock.minX - custom.minX - 20, y: dock.minY - custom.minY + 25))
    precondition(model.railPosition?.docked == true && display.panel.frame == dock)
    let snapped = BubbleModel(preferences: preferences) { _ in }
    precondition(snapped.railPosition == model.railPosition)
    model.apply(Snapshot(projects: Array(original.projects.prefix(1)), online: true, partial: false))
    settle()
    precondition(display.panel.frame.height < dock.height && display.panel.frame.minY == dock.minY)
    precondition(BubbleTint.allCases.count == 24)
    print("Side: native bubble click and drag, grip drag, top and bottom alignment, snap and reload, 24 colors")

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
