rem di-gate.cmd - local release gate (no public CI): parse check -> doc criteria -> detekt -> JVM unit tests -> build -> real-device regression
rem Step 6 runs the real-device regression on the phone given as the first argument.
rem Batch CU (2026-11-15) retired the payload marker step: app.zip / node.zip are gone, so
rem there is no marker left to recompute. The gate went 7 steps -> 6, renumbered in one go.
rem Step 1 (batch AU, D7 T-PARSE-1 option A) parses every driver script before anything
rem expensive runs. Reason it is a gate step and not a nice-to-have: the offline probes read
rem these files as TEXT (ctx.read + regex), and node --check otherwise only runs on MUTATED
rem COPIES inside the ci-probe harness, so a load-time SyntaxError first speaks up on a real
rem device round - and every device round needs its own one-round --allow-model grant.
rem Witness (D5-T-277): a second top-level "function imeShown()" was written into
rem device-check.mjs while the first one was still there. In an ES module that is not silent
rem shadowing, it is "SyntaxError: Identifier 'imeShown' has already been declared" at load.
rem The target list lives in device-guard.PARSE_TARGETS (one authority, C-036), not here.
rem Only one device may be targeted: USB serial YOUR_DEVICE_SERIAL (StepX PZ261A).
rem No emulator: real-device testing only (iron rule #11).
rem NOTE: keep this file pure ASCII - cmd.exe parses bytes in GBK console codepage,
rem       UTF-8 Chinese comments can swallow following ASCII chars and break command lines.
@echo off
setlocal
rem %~dp0 ends with a backslash. In cmd.exe a backslash right before the closing
rem quote escapes it, so "%ROOT%" would glue the next argument onto the path
rem (gradle then reads 'C:\...\android" detekt' as the project dir and dies).
rem Strip the trailing separator once, here, and keep every use quoted.
set "ROOT=%~dp0"
set "ROOT=%ROOT:~0,-1%"
if not defined ANDROID_TOOLCHAIN set "ANDROID_TOOLCHAIN=%USERPROFILE%\toolchain"
if not defined GRADLE_BAT set "GRADLE_BAT=%ANDROID_TOOLCHAIN%\gradle-9.8.1\bin\gradle.bat"
if not defined JAVA_HOME set "JAVA_HOME=%ANDROID_TOOLCHAIN%\jdk-17"
if not defined ANDROID_HOME set "ANDROID_HOME=%ANDROID_TOOLCHAIN%\android-sdk"
if "%DI_STR_AGENT_DIR%"=="" (
  echo Missing DI_STR_AGENT_DIR. Point it at the clean upstream pin before running this gate.
  exit /b 1
)
set "SERIAL=%~1"
rem Accept both "di-gate.cmd SERIAL" and "di-gate.cmd --serial SERIAL".
rem The second form is what device-check.mjs takes, so people naturally type it;
rem if we only accepted the first, the flag would be parsed AS the serial and the
rem regression would red with a confusing "wrong serial" message.
if /i "%~1"=="--serial" goto serial_flag
goto serial_done
:serial_flag
shift
set "SERIAL=%~1"
shift
:serial_done
set "EXTRA=%1 %2 %3 %4 %5 %6 %7 %8 %9"

echo === [1/6] driver script parse check (batch AU / T-PARSE-1 option A) ===
rem node --check over every driver script, target list from device-guard.PARSE_TARGETS.
rem Exit codes: 0 all parse, 1 a real parse failure (blocks), 2 declared gaps (warn only).
rem Without this step a load-time SyntaxError first speaks up on step 5, on a real phone.
node "%ROOT%\parse-check.mjs"
if not errorlevel 2 if errorlevel 1 ( echo PARSE CHECK FAILED & exit /b 1 )
if errorlevel 2 echo [warn] parse check reported gaps - some listed scripts were not parsed this run

echo === [2/6] doc structure criteria (handbook 7.1 ten checks + 7.3 selftest) ===
rem Text-property checks over docs/ + root README + memory/: TOC vs headings, anchors,
rem relative links, table shape, registration, metadata fields, review-date format,
rem generic link text, heading skips, leftovers. Scan floor guards against empty-scan green.
rem It only verifies TEXT properties, never whether a sentence is true.
rem --selftest injects one defect per criterion (must go red), restores (must go green and
rem hash-identical), plus reverse controls so legal writing is not punished.
node "%ROOT%\doc-criteria.mjs"
if errorlevel 1 ( echo DOC CRITERIA FAILED & exit /b 1 )
node "%ROOT%\doc-criteria.mjs" --selftest
if errorlevel 1 ( echo DOC CRITERIA SELFTEST FAILED & exit /b 1 )

echo === [3/6] detekt (platform contract surface) + Android Lint ===
rem S10: lint rides the SAME gradle call as detekt (no extra init-script entry point to migrate).
rem Current reading: 0 errors / 9 warnings (3 ModifierParameter, RedundantLabel, IconXmlAndPng, IconLauncherShape),
rem so abortOnError stays meaningful; warnings are inventoried in docs/07-tasks/s5-maintenance-2026-11-19.md.
call "%GRADLE_BAT%" -p "%ROOT%" "-PstrAgentDir=%DI_STR_AGENT_DIR%" -I "%ROOT%\gradle\str-agent-out.init.gradle" detekt :app:lintDebug --no-daemon -q
if errorlevel 1 ( echo DETEKT FAILED & exit /b 1 )

echo === [4/6] JVM unit tests ===
call "%GRADLE_BAT%" -p "%ROOT%" "-PstrAgentDir=%DI_STR_AGENT_DIR%" -I "%ROOT%\gradle\str-agent-out.init.gradle" :app:testQaUnitTest --no-daemon -q
if errorlevel 1 ( echo UNIT TESTS FAILED & exit /b 1 )

echo === [5/6] build (R8 shrink pipeline) ===
call "%GRADLE_BAT%" -p "%ROOT%" "-PstrAgentDir=%DI_STR_AGENT_DIR%" -I "%ROOT%\gradle\str-agent-out.init.gradle" assembleDebug --no-daemon -q
if errorlevel 1 ( echo BUILD FAILED & exit /b 1 )

echo === [6/6] real-device regression (phone must be online) ===
if "%SERIAL%"=="" (
  echo Missing device serial. Usage: di-gate.cmd SERIAL
  echo   e.g. di-gate.cmd YOUR_DEVICE_SERIAL
  exit /b 1
)
node "%ROOT%\device-check.mjs" --serial %SERIAL% %EXTRA%
if errorlevel 1 ( echo DEVICE REGRESSION FAILED & exit /b 1 )

echo === GATE PASSED ===
