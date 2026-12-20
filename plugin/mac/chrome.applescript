-- Meanwhile: the bridge to Google Chrome.
-- osascript chrome.applescript front              -> "<tabId>\n<url>" of the active tab, or ""
-- osascript chrome.applescript show <tabId> <url> -> brings that tab forward (or opens <url>), prints its id
-- osascript chrome.applescript js <tabId> <code>  -> runs <code> in that tab, prints the result
-- osascript chrome.applescript loading <tabId>    -> "true" / "false" / "gone"

on run argv
	set cmd to item 1 of argv
	if cmd is "front" then return my frontTab()
	if cmd is "show" then return my showTab(item 2 of argv, item 3 of argv)
	if cmd is "js" then return my runJS(item 2 of argv, item 3 of argv)
	if cmd is "loading" then return my isLoading(item 2 of argv)
	return "ERR:unknown command"
end run

on findTab(tid)
	if tid is "" then return {0, 0}
	tell application "Google Chrome"
		set wi to 0
		repeat with w in windows
			set wi to wi + 1
			set ti to 0
			repeat with t in tabs of w
				set ti to ti + 1
				if ((id of t) as text) is tid then return {wi, ti}
			end repeat
		end repeat
	end tell
	return {0, 0}
end findTab

on frontTab()
	tell application "Google Chrome"
		if (count of windows) is 0 then return ""
		set t to active tab of front window
		return ((id of t) as text) & linefeed & (URL of t)
	end tell
end frontTab

on showTab(tid, u)
	set {wi, ti} to my findTab(tid)
	tell application "Google Chrome"
		if wi > 0 then
			set w to window wi
			set active tab index of w to ti
			set index of w to 1
			activate
			return (id of active tab of w) as text
		end if
		if u is "" then return ""
		if (count of windows) is 0 then make new window
		tell front window to set t to make new tab with properties {URL:u}
		activate
		return (id of t) as text
	end tell
end showTab

on runJS(tid, code)
	set {wi, ti} to my findTab(tid)
	if wi is 0 then return "ERR:notab"
	tell application "Google Chrome"
		set r to execute (tab ti of window wi) javascript code
	end tell
	try
		return r as text
	on error
		return ""
	end try
end runJS

on isLoading(tid)
	set {wi, ti} to my findTab(tid)
	if wi is 0 then return "gone"
	tell application "Google Chrome"
		return (loading of tab ti of window wi) as text
	end tell
end isLoading
