package zcx.datainsight.platform.dataset

import javax.xml.parsers.SAXParser
import javax.xml.parsers.SAXParserFactory

/** 禁外部实体/DOCTYPE 的 SAX 解析器工厂（平台层 XML 入口共用；厂商拷贝件另账）。 */
internal object SafeXml {
    fun newSaxParser(): SAXParser {
        val factory = SAXParserFactory.newInstance()
        runCatching { factory.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true) }
        runCatching { factory.setFeature("http://xml.org/sax/features/external-general-entities", false) }
        runCatching { factory.setFeature("http://xml.org/sax/features/external-parameter-entities", false) }
        runCatching { factory.setFeature("http://apache.org/xml/features/nonvalidating/load-external-dtd", false) }
        return factory.newSAXParser()
    }
}
