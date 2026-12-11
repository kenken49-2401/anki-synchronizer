"""Run with Playwright and Chromium. Uses only a synthetic Study Atlas task list."""
import functools
import http.server
import os
import threading
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
server = http.server.ThreadingHTTPServer(
    ('127.0.0.1', 0), functools.partial(http.server.SimpleHTTPRequestHandler, directory=ROOT / 'web'))
threading.Thread(target=server.serve_forever, daemon=True).start()

try:
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.getenv('ATLAS_CHROMIUM') or None, args=['--no-sandbox'])
        for width, theme in [(390, 'light'), (390, 'dark'), (1440, 'light')]:
            context = browser.new_context(viewport={'width': width, 'height': 900},
                                          is_mobile=width == 390, has_touch=width == 390)
            page = context.new_page()
            page.set_default_timeout(7000)
            errors = []
            page.on('pageerror', lambda error: errors.append(str(error)))
            page.goto(f'http://127.0.0.1:{server.server_port}/study-atlas.html#tasks')
            page.evaluate("""theme => {
                document.documentElement.dataset.theme=theme;
                const make=(id,title,offset,opts={})=>({id,title,date:dateOffset(offset),done:false,...opts});
                return window.studyBridge.replace({scienceTagVersion:2,studies:[],scores:[],pastPapers:[],tasks:[
                    make('tomorrow','明日の小テスト',1),
                    make('older','昨日が締切',-1,{time:'17:00'}),
                    make('done','完了済みの既存タスク',-1,{done:true}),
                    make('today','今日のタスク',0,{priority:'high',time:'22:00'}),
                    make('progress','練習問題',3,{quantity:{mode:'total',start:localDate(),daily:3,total:12,unit:'問',entries:{}}}),
                    make('last','翌週のタスク',7),
                ]});
            }""", theme)
            original = page.evaluate('window.studyBridge.get()')
            rows = page.locator('.reminder-title')
            assert rows.all_text_contents() == ['昨日が締切', '今日のタスク', '明日の小テスト', '練習問題', '翌週のタスク']
            expect(page.locator('#taskForm')).to_be_hidden()
            expect(page.get_by_role('button', name='今日のタスク の操作')).to_be_visible()
            expect(page.get_by_role('button', name='削除')).to_have_count(0)
            page.locator('[data-task-view=today]').click()
            assert rows.all_text_contents() == ['昨日が締切', '今日のタスク']
            page.locator('[data-task-view=completed]').click()
            assert rows.all_text_contents() == ['完了済みの既存タスク']
            expect(page.locator('#taskList .task-expand')).to_have_count(0)
            page.locator('[data-task-view=scheduled]').click()
            expect(page.locator('.reminder-row:not([data-task-id=progress]) .task-expand')).to_have_count(0)
            assert page.evaluate('window.studyBridge.get()') == original
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
            page.screenshot(path=f'/tmp/atlas-reminders-{theme}-{width}.png', full_page=True)
            task = page.locator('.reminder-row[data-task-id=today]')
            task.get_by_role('checkbox', name='今日のタスク を完了').click()
            expect(task).to_have_count(0)
            page.locator('[data-task-view=completed]').click()
            task.get_by_role('checkbox', name='今日のタスク を未完了に戻す').click()
            page.locator('[data-task-view=scheduled]').click()
            expect(task).to_be_visible()
            task.get_by_role('button', name='今日のタスク の操作').click()
            expect(task.get_by_role('button', name='編集')).to_be_visible()
            task.get_by_role('button', name='今日取り組む', exact=True).click()
            expect(page.locator('.reminder-today-plan')).to_have_attribute('open', '')
            expect(page.locator('.today-task-list')).to_contain_text('今日のタスク')
            task.get_by_role('button', name='編集').click()
            expect(page.locator('#taskForm')).to_be_visible()
            page.locator('#taskForm [name=title]').fill('今日のタスク（編集済み）')
            page.get_by_role('button', name='変更を保存').click()
            expect(task).to_contain_text('今日のタスク（編集済み）')
            toggle = page.locator('.task-expand[data-task-id=progress]')
            toggle.click()
            expect(toggle).to_have_attribute('aria-expanded', 'true')
            expect(page.get_by_role('button', name='実績を保存')).to_be_visible()
            page.get_by_label('その日の実績（問）').fill('4')
            page.get_by_role('button', name='実績を保存').click()
            expect(toggle).to_contain_text('33%')
            toggle.click()
            expect(toggle).to_have_attribute('aria-expanded', 'false')
            page.get_by_role('button', name='＋ 新規タスク').click()
            page.locator('#taskForm [name=title]').fill('新しく追加した課題')
            page.get_by_role('button', name='追加する').click()
            expect(page.get_by_text('新しく追加した課題', exact=True)).to_be_visible()
            page.reload()
            expect(page.get_by_text('新しく追加した課題', exact=True)).to_be_visible()
            expect(page.locator('.task-expand[data-task-id=progress]')).to_contain_text('33%')
            assert not errors, errors
            context.close()
        browser.close()
    print('PASS: desktop/mobile widths, light/dark, date grouping, filters, complete/reopen, today plan, edit/add, quantity and reload')
finally:
    server.shutdown()
