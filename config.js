/*
 * ===== 서버(Supabase) 연결 정보 =====
 * 이 두 값은 앱이 서버를 찾아가는 주소와 공개용 열쇠예요.
 * 공개용(publishable) 열쇠라서 여기에 적어도 괜찮아요.
 * 데이터는 로그인한 직원만 읽고 쓸 수 있게 서버의 보안 규칙으로 막혀 있어요.
 *
 * ⚠️ 절대 여기에 service_role 키나 데이터베이스 비밀번호를 적지 마세요.
 */
const SUPABASE_URL = 'https://khmrwpripttiwckwlhve.supabase.co';
const SUPABASE_KEY = 'sb_publishable_acuNz_hpDtKRC5-OZgaG7Q_yfUb-Z3-';

// 로그인 아이디 뒤에 자동으로 붙는 주소예요.
// 예: 아이디 jiho → Supabase에는 jiho@balju.app 으로 계정을 만들어요.
const LOGIN_DOMAIN = 'balju.app';
