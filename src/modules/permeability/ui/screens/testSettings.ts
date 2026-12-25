import { repository } from '../../db/repository';
import { testLabel } from '../../domain/types';
import { navigate, type Params } from '../../../../router';
import { h } from '../../../../ui/dom';
import { confirmDialog } from '../../../../ui/components/confirmDialog';
import { errorText, screen, showError } from '../../../../ui/components/layout';

/** 試験の記録の全削除・試験枠を空に戻す */
export async function testSettingsScreen({ testId }: Params): Promise<HTMLElement> {
  const view = await repository.getTestView(testId);
  const { test, project, readings } = view;
  const name = testLabel(test);
  const error = errorText();

  const clear = async (withConditions: boolean) => {
    const ok = await confirmDialog({
      message: withConditions ? `試験 ${test.testNumber} を空の枠に戻しますか？` : `${name} の記録をすべて削除しますか？`,
      detail: withConditions
        ? `試験条件と記録 ${readings.length} 件が削除され、条件未入力の状態に戻ります。元に戻せません。`
        : `記録 ${readings.length} 件が削除され、未測定に戻ります（試験条件は残ります）。元に戻せません。`,
      confirmLabel: withConditions ? '空の枠に戻す' : '記録をすべて削除',
      danger: true,
    });
    if (!ok) return;
    try {
      await repository.clearTest(testId, withConditions);
      navigate(withConditions ? `/permeability/projects/${project.id}` : `/permeability/tests/${testId}`);
    } catch (e) {
      showError(error, e);
    }
  };

  return screen({
    title: `${name} の設定`,
    backHref: `#/permeability/tests/${testId}`,
    backLabel: '試験画面',
    body: [
      h('section', { class: 'card danger-card' },
        h('h2', { class: 'card-heading' }, '記録の全削除'),
        h('p', { class: 'hint' }, '試験をやり直すときに使います。試験条件は残ります。'),
        readings.length > 0
          ? h('button', { type: 'button', class: 'btn btn-danger-outline', onclick: () => void clear(false) }, `記録 ${readings.length} 件をすべて削除`)
          : h('p', { class: 'hint' }, 'この試験にはまだ記録がありません。'),
      ),
      h('section', { class: 'card danger-card' },
        h('h2', { class: 'card-heading' }, '試験枠を空に戻す'),
        h('p', { class: 'hint' }, '別の孔・区間の条件を入れてしまったときや、記録のある試験の試験方法を変えたいときに使います。条件と記録の両方を削除します。'),
        h('button', { type: 'button', class: 'btn btn-danger-outline', onclick: () => void clear(true) }, '条件と記録を削除して空の枠に戻す'),
      ),
      error,
    ],
  });
}
