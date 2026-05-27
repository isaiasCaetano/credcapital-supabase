"""
DOWNLOAD_DOCUMENTOS adaptado para o NOVO formato (Supabase).

Versão idêntica ao original (Selenium scraping do FNET/CVM), exceto:
  - Removida dependência de sqlite3
  - As 3 funções de DB (garantir/obter/registrar) usam Management API
    via _utils.pg em vez de sqlite3.

Roda na mesma pasta. Salva os PDFs/HTMLs em DADOS_DO_SITE/ (idêntico ao original).
"""
import os
import sys
import time
import glob
import shutil
from datetime import date, timedelta
from pathlib import Path

# Adiciona MIGRACAO/ATUALIZACOES ao path pra importar _utils
sys.path.insert(0, str(Path(__file__).resolve().parent))
from _utils import pg as PG

# winsound só existe no Windows; ignora em outras plataformas
try:
    import winsound
except ImportError:  # pragma: no cover
    class _Stub:
        @staticmethod
        def Beep(*a, **k): pass
    winsound = _Stub()  # type: ignore

from selenium import webdriver
from selenium.webdriver.chrome.service import Service
from selenium.webdriver.common.by import By
from selenium.webdriver.support.ui import WebDriverWait
from selenium.webdriver.support import expected_conditions as EC
from selenium.webdriver.support.ui import Select
from webdriver_manager.chrome import ChromeDriverManager
from selenium.common.exceptions import StaleElementReferenceException, TimeoutException, NoSuchElementException, WebDriverException

# --- CONFIGURAÇÕES ---
URL_ALVO = "https://fnet.bmfbovespa.com.br/fnet/publico/abrirGerenciadorDocumentosCVM"


def garantir_tabela_download():
    """Cria a tabela no Supabase se não existir (idempotente)."""
    PG.run_sql("""
        CREATE TABLE IF NOT EXISTS "DATA_DOWNLOAD_DADOS" (
            "ID_DATA_DOWNLOAD_DADOS" BIGSERIAL PRIMARY KEY,
            "DATA_ANTERIOR"          TEXT,
            "DATA_FINAL"             TEXT NOT NULL,
            "TIPO"                   TEXT NOT NULL
        );
        GRANT SELECT ON "DATA_DOWNLOAD_DADOS" TO anon, authenticated;
    """)


def obter_data_inicial(tipo):
    """Retorna (data_anterior_iso, data_inicio_DDMMYYYY).
    data_inicio = MAX(DATA_FINAL) + 1 dia, formatado como DD/MM/YYYY para o filtro do site.
    Se não houver registro anterior retorna (None, '24/03/2026')."""
    res = PG.run_sql(
        f'SELECT MAX("DATA_FINAL") AS ult '
        f'FROM "DATA_DOWNLOAD_DADOS" '
        f'WHERE "TIPO" = {PG.q(tipo)}'
    )
    data_anterior = None
    if isinstance(res, list) and res and res[0].get("ult"):
        data_anterior = res[0]["ult"]
    if data_anterior:
        dt = date.fromisoformat(data_anterior) + timedelta(days=1)
        return data_anterior, dt.strftime('%d/%m/%Y')
    return None, '24/03/2026'


def registrar_download(tipo, data_anterior, data_final_iso):
    """Adiciona um registro histórico no Supabase."""
    PG.insert_rows(
        "DATA_DOWNLOAD_DADOS",
        ["DATA_ANTERIOR", "DATA_FINAL", "TIPO"],
        [(data_anterior, data_final_iso, tipo)],
        on_conflict="",
        verbose=False,
    )
PASTA_DOWNLOAD = os.path.join(os.getcwd(), "DADOS_DO_SITE")
ARQUIVO_PROGRESSO = "progresso_download.txt"
META_PAGINA = 1000  # O Robô VAI reiniciar até chegar nesta página

def iniciar_driver():
    options = webdriver.ChromeOptions()
    options.add_argument("--headless=new")
    options.add_argument("--disable-gpu")
    options.add_argument("--no-sandbox")
    options.add_argument("--start-maximized")
    options.add_argument("user-agent=Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0.0.0 Safari/537.36")
    
    if not os.path.exists(PASTA_DOWNLOAD):
        os.makedirs(PASTA_DOWNLOAD)
    
    prefs = {
        "download.default_directory": PASTA_DOWNLOAD,
        "download.prompt_for_download": False,
        "download.directory_upgrade": True,
        "plugins.always_open_pdf_externally": True,
        "safebrowsing.enabled": True,
        "profile.default_content_setting_values.automatic_downloads": 1
    }
    options.add_experimental_option("prefs", prefs)
    
    service = Service(ChromeDriverManager().install())
    driver = webdriver.Chrome(service=service, options=options)
    return driver

# --- FUNÇÕES DE PROGRESSO ---
def ler_progresso():

    """Lê a última página salva."""
    if os.path.exists(ARQUIVO_PROGRESSO):
        try:
            with open(ARQUIVO_PROGRESSO, "r") as f:
                pag = int(f.read().strip())
                return pag
        except:
            return 1
    return 1

def salvar_progresso(pagina):
    """Salva a página atual no arquivo txt."""
    try:
        with open(ARQUIVO_PROGRESSO, "w") as f:
            f.write(str(pagina))
    except Exception as e:
        print(f"⚠️ Erro ao salvar progresso: {e}")

def aguardar_loading(driver):
    try:
        WebDriverWait(driver, 3).until(
            EC.presence_of_element_located((By.CSS_SELECTOR, "body.loading"))
        )
        WebDriverWait(driver, 60).until_not(
            EC.presence_of_element_located((By.CSS_SELECTOR, "body.loading"))
        )
    except TimeoutException:
        pass
    time.sleep(2)

def esperar_e_renomear(nome_final, pasta_destino):
    """
    Aguarda o download na pasta padrão (PASTA_DOWNLOAD) e move para a pasta_destino.
    """
    time.sleep(0.7)
    timeout = 60
    inicio = time.time()
    
    # Cria a subpasta se não existir (ex: DADOS_DO_SITE/1)
    if not os.path.exists(pasta_destino):
        os.makedirs(pasta_destino)

    while (time.time() - inicio) < timeout:
        # CORREÇÃO: Procura na PASTA_DOWNLOAD (Global), onde o Chrome salva
        arquivos = glob.glob(os.path.join(PASTA_DOWNLOAD, "*"))
        arquivos.sort(key=os.path.getmtime, reverse=True)
        
        if not arquivos:
            time.sleep(1)
            continue
            
        arquivo_recente = arquivos[0]
        
        # Ignora arquivos temporários, pastas ou o próprio arquivo de progresso
        if (os.path.isdir(arquivo_recente) or 
            arquivo_recente.endswith('.crdownload') or 
            arquivo_recente.endswith('.tmp') or 
            "progresso" in arquivo_recente):
            time.sleep(0.5)
            continue

        extensao = os.path.splitext(arquivo_recente)[1]
        caminho_final = os.path.join(pasta_destino, f"{nome_final}{extensao}")
        
        # Se já existir um arquivo com esse nome na pasta destino, apaga para substituir
        if os.path.exists(caminho_final):
            try:
                os.remove(caminho_final)
            except:
                pass

        try:
            # Move da raiz para a subpasta com o nome novo
            shutil.move(arquivo_recente, caminho_final)
            #print(f"   ✅ Renomeado: {nome_final}{extensao}")
        
            return True
        except Exception as e:
            # Se der erro (arquivo em uso), tenta de novo
            time.sleep(1)
            continue
           
        

    return False

def selecionar_via_js(driver, id_elemento, valor):
    driver.execute_script(f"""
        var el = document.getElementById('{id_elemento}');
        if(el){{
            el.value = '{valor}';
            el.dispatchEvent(new Event('change'));
        }}
    """)
    time.sleep(0.5)

#Usar esse para fazer o Download dos relatórios de Rating
def aplicar_filtros_Rating(driver):
    wait = WebDriverWait(driver, 20)
    print("--- Configurando Filtros ---")
    
    driver.execute_script("document.getElementById('showFiltros').click();")
    time.sleep(1)
    
    selecionar_via_js(driver, "tipoFundo", "2")
    aguardar_loading(driver)
    
    selecionar_via_js(driver, "categoriaDocumento", "7")
    aguardar_loading(driver)
    
    try:
        select_tipo = Select(driver.find_element(By.ID, "tipoDocumento"))
        for opt in select_tipo.options:
            texto = opt.text.upper()
            if "RATING" in texto or "CLASSIFICADORA" in texto:
                select_tipo.select_by_visible_text(opt.text)
                print(f"   Filtro Tipo: {opt.text}")
                break
    except:
        pass

    selecionar_via_js(driver, "situacaoAssociacao", "A")

    driver.execute_script("""
        var checkbox = document.getElementById('checkUltimaDataReferencia');
        if (checkbox && !checkbox.checked) {
            checkbox.click();
        }
    """)

    print("   Aplicando Filtros...")
    driver.execute_script("document.getElementById('filtrar').click();")
    aguardar_loading(driver)

    print("   Alterando para 100 registros...")
    try:
        driver.execute_script("""
            var selects = document.getElementsByName('tblDocumentosEnviados_length');
            if (selects.length > 0) {
                selects[0].value = '100';
                selects[0].dispatchEvent(new Event('change'));
            }
        """)
        aguardar_loading(driver)
    except Exception as e:
        print(f"   Erro ao alterar visualização: {e}")

#Usar esse para fazer o Download dos regulamentos
def aplicar_filtros_Regulamento(driver):
    wait = WebDriverWait(driver, 20)
    print("--- Configurando Filtros ---")
    
    driver.execute_script("document.getElementById('showFiltros').click();")
    time.sleep(1)
    
    selecionar_via_js(driver, "tipoFundo", "2")
    aguardar_loading(driver)
    
    selecionar_via_js(driver, "categoriaDocumento", "5")
    aguardar_loading(driver)
    
    
    selecionar_via_js(driver, "situacaoAssociacao", "A")

    driver.execute_script("""
        var checkbox = document.getElementById('checkUltimaDataReferencia');
        if (checkbox && !checkbox.checked) {
            checkbox.click();
        }
    """)

    print("   Aplicando Filtros...")
    driver.execute_script("document.getElementById('filtrar').click();")
    aguardar_loading(driver)

    print("   Alterando para 100 registros...")
    try:
        driver.execute_script("""
            var selects = document.getElementsByName('tblDocumentosEnviados_length');
            if (selects.length > 0) {
                selects[0].value = '100';
                selects[0].dispatchEvent(new Event('change'));
            }
        """)
        aguardar_loading(driver)
    except Exception as e:
        print(f"   Erro ao alterar visualização: {e}")

#Usar para fazer o Download de todos os documentos 
def aplicar_filtros_FIDC_GERAL(driver,data):

    wait = WebDriverWait(driver, 20)
    print("--- Configurando Filtros ---")
    
    driver.execute_script("document.getElementById('showFiltros').click();")
    time.sleep(2)
    
    selecionar_via_js(driver, "tipoFundo", "2")
    aguardar_loading(driver)

    selecionar_via_js(driver, "dataInicial", data)
    aguardar_loading(driver)
        
    selecionar_via_js(driver, "situacaoAssociacao", "A")

    print("   Aplicando Filtros...")
    driver.execute_script("document.getElementById('filtrar').click();")
    aguardar_loading(driver)

    print("   Alterando para 100 registros...")
    try:
        driver.execute_script("""
            var selects = document.getElementsByName('tblDocumentosEnviados_length');
            if (selects.length > 0) {
                selects[0].value = '100';
                selects[0].dispatchEvent(new Event('change'));
            }
        """)
        aguardar_loading(driver)
    except Exception as e:
        print(f"   Erro ao alterar visualização: {e}")    

def processar_paginas_Rating(driver):
    pagina_alvo = ler_progresso()
    pagina_atual = 1
    wait = WebDriverWait(driver, 15)
    
    if pagina_alvo >= META_PAGINA:
        return True

    while True:
        print(f"\n--- PÁGINA ATUAL: {pagina_atual} (Checkpoint: {pagina_alvo} | Meta: {META_PAGINA}) ---")
        
        if pagina_atual >= META_PAGINA:
            print(f"🎯 META DE {META_PAGINA} PÁGINAS ATINGIDA!")
            return True 

        # --- PREPARA A SUBPASTA DA PÁGINA ---
        pasta_pagina = os.path.join(PASTA_DOWNLOAD, str(pagina_atual))

        if pagina_atual < pagina_alvo:
            print(f"⏩ Pulando página {pagina_atual}...")
        else:
            try:
                wait.until(EC.visibility_of_element_located((By.CSS_SELECTOR, "#tblDocumentosEnviados tbody tr")))
            except TimeoutException:
                print("Timeout esperando a tabela.")
                return False 
                
            linhas = driver.find_elements(By.CSS_SELECTOR, "#tblDocumentosEnviados tbody tr")
            
            if not linhas or (len(linhas) == 1 and "Nenhum registro" in linhas[0].text):
                print("Fim dos resultados encontrados no site.")
                return True 
            
            print(f"Processando {len(linhas)} documentos na subpasta /{pagina_atual}...")

            for i in range(len(linhas)):
                try:
                    linhas = driver.find_elements(By.CSS_SELECTOR, "#tblDocumentosEnviados tbody tr")
                    if i >= len(linhas): break
                    
                    linha = linhas[i]
                    colunas = linha.find_elements(By.TAG_NAME, "td")
                    if len(colunas) < 6: continue
                    
                    nome_fundo = colunas[0].text
                    tipo_doc = colunas[3].text
                    data_ref = colunas[5].text.replace('/', '-')
                    
                    if "RATING" in tipo_doc.upper() or "CLASSIFICADORA" in tipo_doc.upper():
                        try:
                            botao_download = linha.find_element(By.CSS_SELECTOR, "a[title='Download do Documento']")
                            href = botao_download.get_attribute("href")
                            if not href or "javascript" in href: continue

                            print(f"⬇️ Baixando: {nome_fundo[:30]}...")
                            driver.execute_script("arguments[0].click();", botao_download)
                            
                            nome_limpo = "".join(c for c in nome_fundo if c.isalnum() or c in (' ', '-', '_', '.'))
                            nome_final = f"{nome_limpo} - {data_ref}"
                            
                            # AQUI passamos a pasta da página
                            esperar_e_renomear(nome_final, pasta_pagina)
                        except Exception:
                            pass
                except StaleElementReferenceException:
                    continue

        # --- PAGINAÇÃO ---
        proxima_pagina = pagina_atual + 1
        print(f"➡️ Tentando ir para a página {proxima_pagina}...")
        sucesso_mudanca = False
        
        try:
            xpath_numero = f"//div[@id='tblDocumentosEnviados_paginate']//a[normalize-space(text())='{proxima_pagina}']"
            botao_numero = driver.find_element(By.XPATH, xpath_numero)
            driver.execute_script("arguments[0].scrollIntoView({block: 'center'});", botao_numero)
            driver.execute_script("arguments[0].click();", botao_numero)
            sucesso_mudanca = True
        except NoSuchElementException:
            xpaths_seguinte = [
                "//a[@id='tblDocumentosEnviados_next']",
                "//li[contains(@class, 'next')]/a",
                "//a[contains(text(), 'Seguinte')]",
                "//a[contains(@class, 'paginate_button') and contains(@class, 'next')]",
                "//div[contains(@class, 'dataTables_paginate')]//a[last()]"
            ]
            
            for xpath in xpaths_seguinte:
                try:
                    botao_next = driver.find_element(By.XPATH, xpath)
                    classes = botao_next.get_attribute("class")
                    try:
                        parent_element = botao_next.find_element(By.XPATH, "./..")
                        parent_classes = parent_element.get_attribute("class")
                    except:
                        parent_classes = ""
                    
                    if "disabled" in classes or "disabled" in parent_classes:
                        print("⏹️ Botão Seguinte DESABILITADO (Fim real).")
                        return True 
                    
                    driver.execute_script("arguments[0].scrollIntoView({block: 'center'});", driver.find_element(By.XPATH, xpath))
                    driver.execute_script("arguments[0].click();", driver.find_element(By.XPATH, xpath))
                    sucesso_mudanca = True
                    break
                except NoSuchElementException:
                    continue
            
            if not sucesso_mudanca:
                 print("❌ FALHA: Nenhum botão de paginação encontrado.")
                 return False 

        if sucesso_mudanca:
            aguardar_loading(driver)
            pagina_atual += 1
            if pagina_atual > pagina_alvo:
                salvar_progresso(pagina_atual)
        else:
            print("⏹️ Fim da paginação (Loop interrompido).")
            return False 

    return True

def processar_paginas_Regulamento(driver):
    pagina_alvo = ler_progresso()
    pagina_atual = 1
    wait = WebDriverWait(driver, 15)
    
    if pagina_alvo >= META_PAGINA:
        return True

    while True:

        print(f"\n--- PÁGINA ATUAL: {pagina_atual} (Checkpoint: {pagina_alvo} | Meta: {META_PAGINA}) ---")
        
        if pagina_atual >= META_PAGINA:
            print(f"🎯 META DE {META_PAGINA} PÁGINAS ATINGIDA!")
            return True 

        # --- PREPARA A SUBPASTA DA PÁGINA ---
        pasta_pagina = os.path.join(PASTA_DOWNLOAD, str(pagina_atual))

        if pagina_atual < pagina_alvo:
            print(f"⏩ Pulando página {pagina_atual}...")
        else:
            try:
                wait.until(EC.visibility_of_element_located((By.CSS_SELECTOR, "#tblDocumentosEnviados tbody tr")))
            except TimeoutException:
                print("Timeout esperando a tabela.")
                return False 
                
            linhas = driver.find_elements(By.CSS_SELECTOR, "#tblDocumentosEnviados tbody tr")
            
            if not linhas or (len(linhas) == 1 and "Nenhum registro" in linhas[0].text):
                print("Fim dos resultados encontrados no site.")
                return True 
            
            print(f"Processando {len(linhas)} documentos na subpasta /{pagina_atual}...")

            for i in range(len(linhas)):
                try:
                    linhas = driver.find_elements(By.CSS_SELECTOR, "#tblDocumentosEnviados tbody tr")
                    if i >= len(linhas): break
                    
                    linha = linhas[i]
                    colunas = linha.find_elements(By.TAG_NAME, "td")
                    if len(colunas) < 6: continue
                    
                    nome_fundo = colunas[0].text
                    tipo_doc = colunas[2].text
                    data_ref = colunas[5].text.replace('/', '-')
                                              
                    try:
                        botao_download = linha.find_element(By.CSS_SELECTOR, "a[title='Download do Documento']")
                        href = botao_download.get_attribute("href")
                    
                        if not href or "javascript" in href: continue

                        print(f"⬇️ Baixando: {nome_fundo[:30]}...")
                        driver.execute_script("arguments[0].click();", botao_download)
                            
                        nome_limpo = "".join(c for c in nome_fundo if c.isalnum() or c in (' ', '-', '_', '.'))
                        nome_final = f"{nome_limpo} - {data_ref}"
                        
                        # AQUI passamos a pasta da página
                        esperar_e_renomear(nome_final, pasta_pagina)
                
                    except Exception:
                        pass
                
                except StaleElementReferenceException:
                    continue

        # --- PAGINAÇÃO ---
        proxima_pagina = pagina_atual + 1
        print(f"➡️ Tentando ir para a página {proxima_pagina}...")
        sucesso_mudanca = False
        
        try:
            xpath_numero = f"//div[@id='tblDocumentosEnviados_paginate']//a[normalize-space(text())='{proxima_pagina}']"
            botao_numero = driver.find_element(By.XPATH, xpath_numero)
            driver.execute_script("arguments[0].scrollIntoView({block: 'center'});", botao_numero)
            driver.execute_script("arguments[0].click();", botao_numero)
            sucesso_mudanca = True
        except NoSuchElementException:
            xpaths_seguinte = [
                "//a[@id='tblDocumentosEnviados_next']",
                "//li[contains(@class, 'next')]/a",
                "//a[contains(text(), 'Seguinte')]",
                "//a[contains(@class, 'paginate_button') and contains(@class, 'next')]",
                "//div[contains(@class, 'dataTables_paginate')]//a[last()]"
            ]
            
            for xpath in xpaths_seguinte:
                try:
                    botao_next = driver.find_element(By.XPATH, xpath)
                    classes = botao_next.get_attribute("class")
                    try:
                        parent_element = botao_next.find_element(By.XPATH, "./..")
                        parent_classes = parent_element.get_attribute("class")
                    except:
                        parent_classes = ""
                    
                    if "disabled" in classes or "disabled" in parent_classes:
                        print("⏹️ Botão Seguinte DESABILITADO (Fim real).")
                        return True 
                    
                    driver.execute_script("arguments[0].scrollIntoView({block: 'center'});", driver.find_element(By.XPATH, xpath))
                    driver.execute_script("arguments[0].click();", driver.find_element(By.XPATH, xpath))
                    sucesso_mudanca = True
                    break
                except NoSuchElementException:
                    continue
            
            if not sucesso_mudanca:
                 print("❌ FALHA: Nenhum botão de paginação encontrado.")
                 return False 

        if sucesso_mudanca:
            aguardar_loading(driver)
            pagina_atual += 1
            if pagina_atual > pagina_alvo:
                salvar_progresso(pagina_atual)
        else:
            print("⏹️ Fim da paginação (Loop interrompido).")
            return False 

    return True

def processar_paginas_paginas(driver):
    
    pagina_alvo = ler_progresso()
    pagina_atual = 1
    wait = WebDriverWait(driver, 15)
    
    # --- NOVO BLOCO DE CÓDIGO AQUI ---
    # Se já passamos da página 1 (ex: caiu na 500), tentamos pular direto.
    if pagina_alvo > 1:
        try:
            # Garante que a tabela existe antes de tentar o comando JS
            wait.until(EC.visibility_of_element_located((By.CSS_SELECTOR, "#tblDocumentosEnviados tbody tr")))
            
            # Chama a função nova
            sucesso_salto = ir_para_pagina_direto(driver, pagina_alvo)
            
            if sucesso_salto:
                pagina_atual = pagina_alvo # Atualiza o contador interno do robô
        except:
            print("Erro ao tentar salto rápido. Voltando ao método normal.")
    # ---------------------------------

    if pagina_alvo >= META_PAGINA:
        return True

    while True:

        print(f"\n--- PÁGINA ATUAL: {pagina_atual} (Checkpoint: {pagina_alvo} | Meta: {META_PAGINA}) ---")
        
        if pagina_atual >= META_PAGINA:
            print(f"🎯 META DE {META_PAGINA} PÁGINAS ATINGIDA!")
            return True 


        if pagina_atual < pagina_alvo:

            print(f"⏩ Pulando página {pagina_atual}...")

        else:

            try:

                wait.until(EC.visibility_of_element_located((By.CSS_SELECTOR, "#tblDocumentosEnviados tbody tr")))

            except TimeoutException:
                print("Timeout esperando a tabela.")
                return False 
                
            linhas = driver.find_elements(By.CSS_SELECTOR, "#tblDocumentosEnviados tbody tr")
            
            if not linhas or (len(linhas) == 1 and "Nenhum registro" in linhas[0].text):
                print("Fim dos resultados encontrados no site.")
                return True 
            
            print(f"Processando {len(linhas)} documentos na subpasta /{pagina_atual}...")

            for i in range(len(linhas)):
                
                try:

                    linhas = driver.find_elements(By.CSS_SELECTOR, "#tblDocumentosEnviados tbody tr")

                    if i >= len(linhas): break
                    
                    linha = linhas[i]
                    colunas = linha.find_elements(By.TAG_NAME, "td")
                                      
                    nome_fundo = colunas[0].text
                    tipo_doc = colunas[2].text
                    #data_ref = colunas[5].text.replace('/', '-')
                    data_ref = colunas[5].text.split(' ')[0].replace('/', '-')
                                              
                    try:
                        
                        botao_download = linha.find_element(By.CSS_SELECTOR, "a[title='Download do Documento']")
                        href = botao_download.get_attribute("href")
                    
                        if not href or "javascript" in href: continue

                        print(f"⬇️ Baixando: {nome_fundo[:30]}...")
                        driver.execute_script("arguments[0].click();", botao_download)
                            
                        nome_limpo = "".join(c for c in nome_fundo if c.isalnum() or c in (' ', '-', '_', '.'))
                        nome_final = f"{nome_limpo}-{tipo_doc}-{data_ref}"
                        
                        esperar_e_renomear(nome_final, PASTA_DOWNLOAD)
                
                    except Exception:
                        pass
                
                except StaleElementReferenceException:
                    continue

        # --- PAGINAÇÃO ---
        proxima_pagina = pagina_atual + 1
        print(f"➡️ Tentando ir para a página {proxima_pagina}...")
        sucesso_mudanca = False
        
        try:
            xpath_numero = f"//div[@id='tblDocumentosEnviados_paginate']//a[normalize-space(text())='{proxima_pagina}']"
            botao_numero = driver.find_element(By.XPATH, xpath_numero)
            driver.execute_script("arguments[0].scrollIntoView({block: 'center'});", botao_numero)
            driver.execute_script("arguments[0].click();", botao_numero)
            sucesso_mudanca = True
        except NoSuchElementException:
            xpaths_seguinte = [
                "//a[@id='tblDocumentosEnviados_next']",
                "//li[contains(@class, 'next')]/a",
                "//a[contains(text(), 'Seguinte')]",
                "//a[contains(@class, 'paginate_button') and contains(@class, 'next')]",
                "//div[contains(@class, 'dataTables_paginate')]//a[last()]"
            ]
            
            for xpath in xpaths_seguinte:
                try:
                    botao_next = driver.find_element(By.XPATH, xpath)
                    classes = botao_next.get_attribute("class")
                    try:
                        parent_element = botao_next.find_element(By.XPATH, "./..")
                        parent_classes = parent_element.get_attribute("class")
                    except:
                        parent_classes = ""
                    
                    if "disabled" in classes or "disabled" in parent_classes:
                        print("⏹️ Botão Seguinte DESABILITADO (Fim real).")
                        return True 
                    
                    driver.execute_script("arguments[0].scrollIntoView({block: 'center'});", driver.find_element(By.XPATH, xpath))
                    driver.execute_script("arguments[0].click();", driver.find_element(By.XPATH, xpath))
                    sucesso_mudanca = True
                    break
                except NoSuchElementException:
                    continue
            
            if not sucesso_mudanca:
                 print("❌ FALHA: Nenhum botão de paginação encontrado.")
                 return False 

        if sucesso_mudanca:
            aguardar_loading(driver)
            pagina_atual += 1
            if pagina_atual > pagina_alvo:
                salvar_progresso(pagina_atual)
        else:
            print("⏹️ Fim da paginação (Loop interrompido).")
            return False 

    return True

def ir_para_pagina_direto(driver, numero_pagina):
    """
    Usa a API do DataTables para pular diretamente para a página desejada
    sem precisar clicar em 'Próximo' várias vezes.
    """
    try:
        print(f"🚀 Teleportando para a página {numero_pagina}...")
        # O DataTables usa índice base 0 (Página 1 = índice 0, Página 500 = índice 499)
        indice = int(numero_pagina) - 1
        
        # INJEÇÃO DE JAVASCRIPT:
        driver.execute_script(f"""
            var table = $('#tblDocumentosEnviados').DataTable();
            table.page({indice}).draw('page');
        """)
        
        aguardar_loading(driver)
        time.sleep(3) # Tempo para garantir que os dados carregaram
        return True
    except Exception as e:
        print(f"⚠️ Não foi possível pular via JS: {e}")
        return False

# --- EXECUÇÃO PRINCIPAL ---
if __name__ == "__main__":
    garantir_tabela_download()
    DATA_ANTERIOR, DATA_INICIO_FILTRO = obter_data_inicial('fundo')
    DATA_FINAL_ISO = date.today().isoformat()

    print(f"\n📅 Período do download: {DATA_INICIO_FILTRO or '(sem filtro)'} até {DATA_FINAL_ISO}")

    while True:
        if ler_progresso() >= META_PAGINA:
            print(f"\n🎉 SUCESSO! Meta de {META_PAGINA} páginas alcançada.")
            try:
                winsound.Beep(1000, 1000)
            except:
                pass
            registrar_download('fundo', DATA_ANTERIOR, DATA_FINAL_ISO)
            break

        driver = None
        try:
            print(f"\n🚀 Iniciando robô... (Meta: Página {META_PAGINA})")
            driver = iniciar_driver()

            driver.get(URL_ALVO)
            aguardar_loading(driver)

            # Escolha a função desejada
            # aplicar_filtros_Rating(driver)
            #aplicar_filtros_Regulamento(driver)
            aplicar_filtros_FIDC_GERAL(driver, DATA_INICIO_FILTRO)

            # sucesso_total = processar_paginas_Rating(driver)
            #sucesso_total = processar_paginas_Regulamento(driver)
            sucesso_total = processar_paginas_paginas(driver)

            if sucesso_total:
                print("\n✅ Processo concluído com sucesso!")
                try:
                    winsound.Beep(1000, 1000)
                except:
                    pass
                registrar_download('fundo', DATA_ANTERIOR, DATA_FINAL_ISO)
                break
            else:
                print("\n⚠️ Ocorreu uma falha na paginação. Reiniciando navegador...")

        except Exception as e:
            print(f"\n💥 ERRO CRÍTICO: {e}")
            print("⏳ Reiniciando em 2 segundos...")
            time.sleep(2)

        finally:
            if driver:
                try:
                    driver.quit()
                except:
                    pass